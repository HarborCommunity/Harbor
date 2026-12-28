import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";
import { act, draw } from "./helpers/picker-dom.tsx";

const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { suwayomiAuthFor } = await import("../src/lib/manga/sources/suwayomi/auth-registry.ts");
const { configServer } = await import("../src/lib/manga/sources/suwayomi/transport.ts");
const panel = "../src/views/manga/manga-sources-panel/suwayomi";
const { SuwayomiWorkspace } = await import(`${panel}/suwayomi-workspace.tsx`);
const { addServer, listServers, removeServer, setActiveServer, updateServer } = await import(
  `${panel}/servers-store.ts`
);

type Server = {
  /** The repositories the server holds. */
  stores: string[];
  /** How many extensions a repository brings, by its address. One when it is not listed. */
  brings?: Record<string, number>;
  password?: string;
  refuses?: "removeExtensionStore" | "extensionStores" | "fetchExtensions";
  /** Holds the answers to what is asked from now on back until it settles. */
  waits?: Promise<void>;
};

const asked = (query: string) =>
  /aboutServer|\w+ExtensionStore|fetchExtensions|extensionStores|extensions/.exec(query)?.[0];

/** Answers like Suwayomi, which refuses with an empty field beside the error and HTTP 200. */
function answer(server: Server, query: string, url: string): unknown {
  const field = asked(query);
  const extensions = server.stores.flatMap((repo) =>
    Array.from({ length: server.brings?.[repo] ?? 1 }, (_, i) => {
      const name = `${repo}#${i}`;
      return { pkgName: name, name, storeIndexUrl: repo, isInstalled: true };
    }),
  );
  const nodes = server.stores.map((indexUrl) => ({ name: indexUrl, indexUrl }));
  if (field === server.refuses && !query.includes("totalCount"))
    return { data: { [field!]: null }, errors: [{ message: "No" }] };
  switch (field) {
    case "aboutServer":
      return { data: { aboutServer: { version: "2" } } };
    case "removeExtensionStore":
      server.stores = server.stores.filter((store) => store !== url);
      return { data: { removeExtensionStore: { clientMutationId: null } } };
    case "addExtensionStore":
      server.stores = [...server.stores, url];
      return { data: { addExtensionStore: { extensionStore: { indexUrl: url } } } };
    case "fetchExtensions":
      return { data: { fetchExtensions: { clientMutationId: null, extensions } } };
    case "extensionStores":
      return { data: { extensionStores: { totalCount: nodes.length, nodes } } };
    case "extensions":
      return { data: { extensions: { nodes: extensions } } };
    default:
      return { data: null, errors: [{ message: "Unknown" }] };
  }
}

const one = "https://one.test/index.min.json";
const two = "https://two.test/index.min.json";

/** The manga page's part for Suwayomi with these servers, the first one in use. */
async function openPage(t: TestContext, servers: Record<string, Server>) {
  // Harbor leaves a pause between two requests to one server.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const changes: string[] = [];
  const logins: string[] = [];
  const fields: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    const { hostname, pathname } = new URL(String(input), "http://localhost");
    const server = servers[hostname];
    if (!server || pathname !== "/api/graphql") return new Response("", { status: 404 });
    const sent = new Headers(init?.headers).get("authorization");
    logins.push(`${hostname} ${sent}`);
    if (server.password && sent !== `Basic ${btoa(`me:${server.password}`)}`)
      return new Response("", { status: 401 });
    const { query, variables } = JSON.parse(String(init?.body));
    if (query.includes("removeExtensionStore")) changes.push(`${hostname} ${variables.url}`);
    fields.push(`${hostname} ${asked(query)}`);
    const reply = answer(server, query, variables.url);
    await server.waits;
    return Response.json(reply);
  });
  const settle = async () => {
    for (let same = 0, before = ""; same < 12;) {
      await act(async () => {
        await new Promise((resolve) => setImmediate(resolve));
        t.mock.timers.tick(150);
      });
      const now = document.body.innerHTML;
      same = now === before ? same + 1 : 0;
      before = now;
    }
  };
  const change = async (run: () => unknown) => {
    await act(run);
    await settle();
  };
  localStorage.clear();
  const hosts = Object.keys(servers);
  for (const host of hosts) addServer(host, `http://${host}`, { username: "me", password: "old" });
  const id = (host: string) => listServers().find((s: { name: string }) => s.name === host).id;
  setActiveServer(id(hosts[0]));
  const page = await draw(
    <SettingsProvider>
      <SuwayomiWorkspace />
    </SettingsProvider>,
  );
  t.after(page.unmount);
  await settle();
  const buttons = (of: ParentNode = document) => [...of.querySelectorAll("button")];
  const about = (address: string) =>
    buttons().filter((button) => button.getAttribute("aria-label")?.endsWith(address));
  return {
    changes,
    /** Each request's server and the login sent with it. */
    logins,
    /** Each request's server and what it asked for. */
    fields,
    change,
    /** The repositories listed, each by the button that removes it. */
    repos: () => [one, two].filter((address) => about(address).length > 0),
    /** The installed extensions listed, each by the button that uninstalls it. */
    extensions: () => [one, two].filter((address) => about(`${address}#0`).length > 0),
    alerts: () => [...document.querySelectorAll('[role="alert"]')],
    press: (button: Element) =>
      change(() => button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }))),
    remove: async (address: string) => {
      const [button] = about(address);
      await change(() => button.dispatchEvent(new window.MouseEvent("click", { bubbles: true })));
    },
    removeTwice: async (address: string) => {
      const [button] = about(address);
      await change(() => {
        for (let i = 0; i < 2; i++)
          button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
    },
    add: async (address: string) => {
      const field = document.querySelector<HTMLInputElement>('input[inputmode="url"]')!;
      const { set } = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!;
      await act(() => {
        set!.call(field, address);
        field.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      const enter = new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true });
      await change(() => field.dispatchEvent(enter));
    },
    use: (host: string) => change(() => setActiveServer(id(host))),
    correct: (host: string, password: string) =>
      change(() => updateServer(id(host), { auth: { username: "me", password } })),
    removeLogin: (host: string) => change(() => updateServer(id(host), { auth: null })),
  };
}

type Page = Awaited<ReturnType<typeof openPage>>;

/** The one thing the page complains about, which every language has words for. */
async function complaint(page: Page): Promise<Element> {
  const alerts = page.alerts();
  assert.equal(alerts.length, 1, "one message is shown");
  const said = [...alerts[0].querySelectorAll("*"), alerts[0]]
    .filter((part) => part.children.length === 0)
    .map((part) => part.textContent!)
    .filter(Boolean);
  assert.ok(said.length > 0);
  for (const { code } of LANGUAGES) {
    if (code === "en") continue;
    const { default: words } = await import(`../src/lib/i18n/locales/${code}.ts`);
    for (const text of said) assert.ok(words[text], `${code}: ${text}`);
  }
  return alerts[0];
}

test("a refused removal is told and the repository stays", async (t) => {
  const server: Server = { stores: [one, two], refuses: "removeExtensionStore" };
  const page = await openPage(t, { "a.test": server });
  assert.deepEqual(page.repos(), [one, two]);
  assert.equal(page.alerts().length, 0);
  await page.remove(one);
  await complaint(page);
  assert.deepEqual(page.repos(), [one, two]);

  server.refuses = undefined;
  await page.remove(one);
  assert.equal(page.alerts().length, 0);
  assert.deepEqual(page.repos(), [two]);
});

test("a list that fails is not shown as empty and can be asked for again", async (t) => {
  const server: Server = { stores: [one], refuses: "extensionStores" };
  const page = await openPage(t, { "a.test": server });
  const retry = (await complaint(page)).querySelector("button")!;
  server.refuses = undefined;
  await page.press(retry);
  assert.equal(page.alerts().length, 0);
  assert.deepEqual(page.repos(), [one]);

  server.refuses = "extensionStores";
  await page.add(two);
  await complaint(page);
  assert.deepEqual(page.repos(), [one], "what is known stays");
});

test("another server never shows or changes what the one before holds", async (t) => {
  const servers: Record<string, Server> = {
    "a.test": { stores: [one] },
    "b.test": { stores: [two] },
  };
  const page = await openPage(t, servers);
  assert.deepEqual([page.repos(), page.extensions()], [[one], [one]]);
  let release!: () => void;
  servers["b.test"].waits = new Promise((resolve) => (release = resolve));
  await page.use("b.test");
  assert.deepEqual([page.repos(), page.extensions()], [[], []]);
  await page.use("a.test");
  assert.deepEqual([page.repos(), page.extensions()], [[one], [one]]);
  await page.change(release);
  assert.deepEqual([page.repos(), page.extensions()], [[one], [one]], "a late answer is left out");
  await page.use("b.test");
  assert.deepEqual([page.repos(), page.extensions()], [[two], [two]]);
  await page.remove(two);
  assert.deepEqual(page.changes, [`b.test ${two}`]);
});

test("a repository that brings no new extensions says so", async (t) => {
  const server: Server = { stores: [one] };
  const page = await openPage(t, { "a.test": server });
  await page.add(two);
  assert.equal(page.alerts().length, 0);

  await page.remove(two);
  server.brings = { [two]: 0 };
  await page.add(two);
  const nothingNew = (await complaint(page)).textContent;
  assert.deepEqual(page.repos(), [one, two], "it was added all the same");

  await page.remove(two);
  assert.equal(page.alerts().length, 0);
  server.refuses = "fetchExtensions";
  await page.add(two);
  const unread = (await complaint(page)).textContent;
  assert.notEqual(unread, nothingNew, "what a server could not read is not called empty");
  assert.deepEqual(page.repos(), [one, two]);
});

test("an older list never replaces a newer one", async (t) => {
  const server: Server = { stores: [one], refuses: "extensionStores" };
  const page = await openPage(t, { "a.test": server });
  const retry = (await complaint(page)).querySelector("button")!;
  const releases: Array<() => void> = [];
  const hold = () => (server.waits = new Promise((resolve) => releases.push(resolve)));
  hold();
  await page.press(retry);
  server.refuses = undefined;
  hold();
  await page.press(retry);
  server.waits = undefined;
  await page.add(two);
  assert.deepEqual([page.repos(), page.alerts().length], [[one, two], 0]);
  for (const release of releases) {
    await page.change(release);
    assert.deepEqual([page.repos(), page.alerts().length], [[one, two], 0]);
  }
});

test("a login removed from a server is not sent to it any more", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one] } });
  assert.deepEqual(new Set(page.logins), new Set([`a.test Basic ${btoa("me:old")}`]));
  page.logins.length = 0;
  await page.removeLogin("a.test");
  assert.deepEqual(new Set(page.logins), new Set(["a.test null"]));
  assert.deepEqual(page.repos(), [one]);
});
test("a double click removes a repository once", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one, two] } });
  await page.removeTwice(one);
  assert.deepEqual(page.changes, [`a.test ${one}`]);
  assert.deepEqual([page.repos(), page.alerts().length], [[two], 0]);
});
test("a removal that ends after the page was left asks the server nothing more", async (t) => {
  const server: Server = { stores: [one] };
  const page = await openPage(t, { "a.test": server, "b.test": { stores: [] } });
  let release!: () => void;
  server.waits = new Promise((resolve) => (release = resolve));
  await page.remove(one);
  await page.use("b.test");
  page.fields.length = 0;
  await page.change(release);
  assert.deepEqual(page.fields, ["a.test fetchExtensions"]);
});

test("a server added again without a login gets none", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one] } });
  await page.change(() => addServer("a.test", "http://a.test"));
  page.logins.length = 0;
  await page.add(two);
  assert.deepEqual(new Set(page.logins), new Set(["a.test null"]));
});
test("the login kept for an address is that of a server saved there", () => {
  localStorage.clear();
  const login = (host: string) => suwayomiAuthFor(`http://${host}/cover.jpg`);
  const old = `Basic ${btoa("me:old")}`;
  const first = addServer("first", "http://x.test", { username: "me", password: "old" });
  const second = addServer("second", "http://y.test");
  updateServer(second.id, { baseUrl: "http://x.test" });
  assert.equal(login("x.test"), old, "another server there without one takes nothing away");
  updateServer(first.id, { baseUrl: "http://z.test" });
  assert.deepEqual([login("x.test"), login("z.test")], [undefined, old], "it moves along");
  removeServer(first.id);
  assert.equal(login("z.test"), undefined);

  const inAddress = addServer("third", "http://me:old@w.test");
  assert.equal(login("w.test"), old);
  updateServer(inAddress.id, { baseUrl: "http://v.test" });
  assert.deepEqual([login("w.test"), login("v.test")], [undefined, old]);

  configServer({ baseUrl: "http://u.test", auth: { username: "me", password: "old" } });
  assert.equal(login("u.test"), old);
  updateServer(second.id, { baseUrl: "http://u.test" });
  assert.equal(login("u.test"), undefined, "a login that was only tried out is not kept");
});

test("another login does not keep what was said to the one before", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one], refuses: "removeExtensionStore" } });
  await page.remove(one);
  await complaint(page);
  await page.correct("a.test", "new");
  assert.equal(page.alerts().length, 0);
  assert.deepEqual(page.repos(), [one]);
});

test("a corrected password brings the repositories back", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one], password: "new" } });
  assert.deepEqual(page.repos(), []);
  await page.correct("a.test", "new");
  assert.deepEqual([page.repos(), page.extensions()], [[one], [one]]);
});
