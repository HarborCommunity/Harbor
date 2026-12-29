import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";
import { act, draw } from "./helpers/picker-dom.tsx";

const { inApp } = await import("./helpers/in-app.tsx");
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
  /** How many of them are installed, by the repository's address. All when it is not listed. */
  installs?: Record<string, number>;
  /** How many of them the server already calls obsolete, by the repository's address. */
  stale?: Record<string, number>;
  /** Repositories that are gone while their installed extensions are still there. */
  left?: string[];
  /** What became of single extensions since, by their name. */
  since?: Record<string, { repo?: string; installed?: boolean; isInstalled?: boolean }>;
  password?: string;
  refuses?: "removeExtensionStore" | "extensionStores" | "fetchExtensions";
  /** Leaves this one empty without saying why. */
  leavesOut?: "removeExtensionStore" | "extensionStores" | "extensions";
  /** Fails over its extensions for a reason of its own. */
  breaks?: boolean;
  /** What stands before the server lets nobody at its newer interface. */
  closed?: boolean;
  /** Sends what was asked for beside the error. */
  half?: boolean;
  /** Names the repositories otherwise than by their address. */
  names?: Record<string, string>;
  /** What an extension's repository is called over the newer interface. Both when it is not set. */
  calls?: "repo" | "storeIndexUrl";
  /** Does not answer over its older interface. */
  newer?: boolean;
  /** Knows no repositories: with the newer interface, or with the older one alone. */
  old?: "graphql" | "rest";
  offline?: boolean;
  /** Takes too long over this one. */
  slow?: "addExtensionStore";
  /** Does what it is asked, but its answer never arrives. */
  loses?: "addExtensionStore" | "removeExtensionStore";
  /** Says it added a repository without its address. */
  nameless?: boolean;
  /** Holds the answers to what is asked from now on back until it settles. */
  waits?: Promise<void>;
};

const asked = (query: string) =>
  /aboutServer|\w+ExtensionStore|fetchExtensions|extensionStores|extensions/.exec(query)?.[0];

const extensionsOf = (server: Server) =>
  [...new Set([...server.stores, ...(server.left ?? [])])].flatMap((repo) =>
    Array.from({ length: server.brings?.[repo] ?? 1 }, (_, i) => {
      const name = `${repo}#${i}`;
      const installed = i < (server.installs?.[repo] ?? Infinity);
      const obsolete = i < (server.stale?.[repo] ?? 0) || !server.stores.includes(repo);
      const state = { isInstalled: installed, installed, isObsolete: obsolete, obsolete };
      return { pkgName: name, name, repo, ...state };
    })
      .filter((extension) => extension.installed || server.stores.includes(repo))
      .map((extension) => ({ ...extension, ...server.since?.[extension.name] })),
  );

/** Answers like Suwayomi, which refuses with an empty field beside the error and HTTP 200. */
function answer(server: Server, query: string, url: string): unknown {
  const field = asked(query);
  if (field && field === server.leavesOut) return { data: { [field]: null } };
  if (field === server.refuses) {
    const data = server.half ? take(server, field, url).data : { [field!]: null };
    return { data, errors: [{ message: "No" }] };
  }
  if (field === "extensions" && server.breaks)
    return { data: null, errors: [{ message: "Internal error" }] };
  const unknown = { repo: "storeIndexUrl", storeIndexUrl: "repo" }[server.calls ?? ""];
  if (field === "extensions" && unknown && new RegExp(`\\b${unknown}\\b`).test(query))
    return { errors: [{ message: `Validation error (FieldUndefined@[${unknown}])` }] };
  if (server.old && /Store/.test(field ?? ""))
    return {
      errors: [{ message: `Validation error (FieldUndefined@[${field}]) : No such field` }],
    };
  return take(server, field, url);
}

function take(server: Server, field: string | undefined, url: string): { data: unknown } {
  const extensions = extensionsOf(server).map(({ repo, ...e }) => ({
    ...e,
    ...(server.calls !== "storeIndexUrl" && { repo }),
    ...(server.calls !== "repo" && { storeIndexUrl: repo }),
  }));
  const nodes = server.stores.map((indexUrl) => ({
    name: server.names?.[indexUrl] ?? indexUrl,
    indexUrl,
  }));
  switch (field) {
    case "aboutServer":
      return { data: { aboutServer: { version: "2" } } };
    case "removeExtensionStore":
      server.stores = server.stores.filter((store) => store !== url);
      return { data: { removeExtensionStore: { clientMutationId: null } } };
    case "addExtensionStore":
      if (server.nameless) return { data: { addExtensionStore: { extensionStore: {} } } };
      server.stores = [...server.stores, url];
      return { data: { addExtensionStore: { extensionStore: { indexUrl: url } } } };
    case "fetchExtensions":
      return { data: { fetchExtensions: { clientMutationId: null, extensions } } };
    case "extensionStores":
      return { data: { extensionStores: { totalCount: nodes.length, nodes } } };
    case "extensions":
      return { data: { extensions: { nodes: extensions } } };
    default:
      return { data: null };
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
    if (!server || server.offline) throw new TypeError("offline");
    const sent = new Headers(init?.headers).get("authorization");
    logins.push(`${hostname} ${sent}`);
    // Suwayomi 2.4 says "Not Found" to a wrong login and refuses only its own page.
    if (server.password && sent !== `Basic ${btoa(`me:${server.password}`)}`)
      return new Response("", { status: pathname === "/" ? 401 : 404 });
    if (server.closed && pathname === "/api/graphql") return new Response("", { status: 401 });
    if (server.newer && pathname !== "/api/graphql") return new Response("", { status: 404 });
    // Its older interface answers as well and always has the source for local files.
    if (pathname === "/api/v1/source/list")
      return Response.json([{ id: "0", name: "Local source", lang: "localsourcelang" }]);
    if (pathname === "/api/v1/extension/list") {
      if (server.leavesOut === "extensions") return new Response("", { status: 500 });
      const listed = extensionsOf(server);
      await server.waits;
      return Response.json(listed);
    }
    if (pathname !== "/api/graphql") return new Response("Not Found", { status: 404 });
    // A browser gets a page to try questions on, from an older server the one it has for any address.
    if (init?.method !== "POST") return new Response("<html></html>");
    if (server.old === "rest") return new Response("Not Found", { status: 404 });
    const { query, variables } = JSON.parse(String(init?.body));
    if (query.includes("removeExtensionStore")) changes.push(`${hostname} ${variables.url}`);
    fields.push(`${hostname} ${asked(query)}`);
    if (server.slow && asked(query) === server.slow) throw new DOMException("", "TimeoutError");
    const reply = answer(server, query, variables.url);
    if (server.loses && asked(query) === server.loses) throw new TypeError("cut off");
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
  const page = await draw(inApp(<SuwayomiWorkspace />));
  t.after(page.unmount);
  await settle();
  const buttons = (of: ParentNode = document) => [...of.querySelectorAll("button")];
  const addressField = () => document.querySelector<HTMLInputElement>('input[inputmode="url"]');
  const fill = (field: Element | null, text: string) =>
    act(() => {
      const { set } = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!;
      set!.call(field, text);
      field!.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  const type = (address: string) => fill(addressField(), address);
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
    field: addressField,
    fill,
    type,
    add: async (address: string, times = 1) => {
      await type(address);
      await change(() => {
        for (let i = 0; i < times; i++) {
          const enter = new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true });
          addressField()!.dispatchEvent(enter);
        }
      });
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
  assert.ok(!page.fields.includes("a.test aboutServer"), "a server that answers is not tried out");

  server.refuses = undefined;
  await page.remove(one);
  assert.equal(page.alerts().length, 0);
  assert.deepEqual(page.repos(), [two]);
});

test("what a server leaves out without a word counts as failed", async (t) => {
  const server: Server = { stores: [one], leavesOut: "removeExtensionStore" };
  const page = await openPage(t, { "a.test": server });
  await page.remove(one);
  assert.match((await complaint(page)).textContent!, /Couldn't remove/);
  server.leavesOut = "extensionStores";
  await page.add(two);
  assert.match((await complaint(page)).textContent!, /Could not load this list/);
  assert.deepEqual(page.repos(), [one]);
});

test("a repository on GitHub is listed by its owner and name", async (t) => {
  const stores = [
    "https://github.com/anna/manga/raw/repo/index.pb",
    "https://raw.githubusercontent.com/ben/comics/repo/index.min.json",
    one,
  ];
  await openPage(t, { "a.test": { stores } });
  const texts = [...document.querySelectorAll("span")].map((part) => part.textContent);
  for (const name of ["anna/manga", "ben/comics", "one.test"])
    assert.ok(texts.includes(name), name);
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
  assert.deepEqual(page.extensions(), [one, two], "what it brings is listed at once");

  await page.remove(two);
  assert.deepEqual(page.extensions(), [one]);
  server.brings = { [two]: 0 };
  await page.add(two);
  const nothingNew = (await complaint(page)).textContent;
  assert.deepEqual(page.repos(), [one, two], "it was added all the same");

  await page.remove(two);
  assert.equal(page.alerts().length, 0);
  server.refuses = "fetchExtensions";
  await page.add(two);
  const unread = (await complaint(page)).textContent!;
  assert.notEqual(unread, nothingNew, "what a server could not read is not called empty");
  assert.match(unread, /repository was added/);
  assert.deepEqual(page.repos(), [one, two]);

  await page.remove(two);
  server.half = true;
  await page.add(two);
  assert.equal((await complaint(page)).textContent, unread, "also with a list beside the error");
});

test("an error counts also when an answer comes with it", async (t) => {
  const server: Server = { stores: [one], refuses: "removeExtensionStore", half: true };
  const page = await openPage(t, { "a.test": server });
  await page.remove(one);
  await complaint(page);

  server.refuses = "extensionStores";
  await page.use("a.test");
  await page.correct("a.test", "new");
  await complaint(page);
  assert.deepEqual(page.repos(), [], "half a list is not shown as the list");
});

test("a server without repositories has no field for them", async (t) => {
  const servers: Record<string, Server> = {
    "older.test": { stores: [], old: "graphql" },
    "oldest.test": { stores: [], old: "rest" },
    "a.test": { stores: [one] },
  };
  const page = await openPage(t, servers);
  for (const host of ["older.test", "oldest.test"]) {
    await page.use(host);
    assert.deepEqual([!page.field(), page.alerts().length], [true, 0], host);
  }
  await page.use("a.test");
  assert.ok(page.field());
  servers["a.test"].old = "graphql";
  await page.add(two);
  assert.match((await complaint(page)).textContent!, /too old/);
});

test("a server that does not answer says so and can be asked again", async (t) => {
  const server: Server = { stores: [one], offline: true };
  const page = await openPage(t, { "gone.test": server });
  const retry = (await complaint(page)).querySelector("button")!;
  server.offline = false;
  await page.press(retry);
  assert.deepEqual([page.repos(), page.alerts().length], [[one], 0]);

  server.offline = true;
  await page.remove(one);
  assert.match((await complaint(page)).textContent!, /Could not reach this server/);
  await page.add(two);
  assert.match((await complaint(page)).textContent!, /Could not reach this server/);
});

test("a change whose answer got lost shows what the server really holds", async (t) => {
  const server: Server = { stores: [one], loses: "removeExtensionStore" };
  const page = await openPage(t, { "a.test": server });
  await page.remove(one);
  await complaint(page);
  assert.deepEqual([page.repos(), page.extensions()], [[], []]);
  server.loses = "addExtensionStore";
  await page.add(two);
  await complaint(page);
  assert.deepEqual([page.repos(), page.extensions()], [[two], [two]]);
});

test("what is no address changes nothing, so nothing is asked again", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one] } });
  const before = page.logins.length;
  await page.add("no address");
  await complaint(page);
  assert.equal(page.logins.length, before);
});

test("one message is shown when the list fails as well, with the button that asks again", async (t) => {
  const server: Server = { stores: [one] };
  const page = await openPage(t, { "a.test": server });
  server.offline = true;
  await page.remove(one);
  const alert = await complaint(page);
  assert.match(alert.textContent!, /Could not reach this server/);
  server.offline = false;
  await page.press(alert.querySelector("button")!);
  assert.deepEqual([page.repos(), page.alerts().length], [[one], 0]);
});

test("a list that cannot be read does not hide what is wrong with an address", async (t) => {
  const server: Server = { stores: [one], refuses: "extensionStores" };
  const page = await openPage(t, { "a.test": server });
  await complaint(page);
  await page.add("no address");
  const said = page.alerts().map((alert) => alert.textContent!);
  assert.equal(said.length, 2);
  assert.match(said[0], /Could not load this list/);
  assert.match(said[1], /repository URL/);
});

test("a server that takes too long is not called too old", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one], slow: "addExtensionStore" } });
  await page.add(two);
  assert.equal((await complaint(page)).textContent, "Could not reach this server");
});

test("what is no address is told without asking the server", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one] } });
  page.fields.length = 0;
  await page.add("manga");
  assert.match((await complaint(page)).textContent!, /repository URL/);
  assert.deepEqual(page.fields, []);
});

test("a repository without an address was not added", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one], nameless: true } });
  await page.add(two);
  assert.equal((await complaint(page)).textContent, "The server could not load that repository");
});

test("an address typed while another is added stays", async (t) => {
  const server: Server = { stores: [] };
  const page = await openPage(t, { "a.test": server });
  let release!: () => void;
  server.waits = new Promise((resolve) => (release = resolve));
  await page.add(one, 2);
  await page.type(two);
  await page.change(release);
  assert.equal(page.fields.filter((asks) => asks.endsWith("addExtensionStore")).length, 1);
  assert.deepEqual([page.repos(), page.field()!.value], [[one], two]);
  await page.add(two);
  assert.equal(page.field()!.value, "");
});

test("an addition that ends after the page was left asks the server for no list", async (t) => {
  const server: Server = { stores: [] };
  const page = await openPage(t, { "a.test": server, "b.test": { stores: [] } });
  let release!: () => void;
  server.waits = new Promise((resolve) => (release = resolve));
  await page.add(one);
  await page.use("b.test");
  page.fields.length = 0;
  await page.change(release);
  assert.deepEqual(page.fields, ["a.test fetchExtensions"]);
});

test("React is not given the password as a name for a part of the page", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one] } });
  await page.correct("a.test", "bobs-word");
  const field = page.field() as unknown as Record<string, any>;
  let part = field[Object.keys(field).find((key) => key.startsWith("__reactFiber$"))!];
  const names: string[] = [];
  for (; part; part = part.return) if (part.key) names.push(part.key);
  assert.ok(names.length > 0);
  assert.ok(!names.join().includes("bobs-word"));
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
  assert.equal(login("u.test"), undefined, "a login of no saved server is not kept");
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
  assert.match((await complaint(page)).textContent!, /^Wrong username or password/);
  const said = document.body.textContent!;
  assert.equal(said.split("Wrong username or password").length, 3, "the extensions say it too");
  assert.ok(!said.includes("Could not reach this server"));
  assert.deepEqual(page.repos(), []);
  await page.add(two);
  assert.match((await complaint(page)).textContent!, /^Wrong username or password/, "said once");
  await page.correct("a.test", "new");
  assert.deepEqual([page.repos(), page.extensions()], [[one], [one]]);
  assert.equal(page.alerts().length, 0);
});

test("a server whose newer interface is closed is not taken for an old one", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one], closed: true } });
  assert.ok(page.field());
  assert.match((await complaint(page)).textContent!, /^Wrong username or password/);
});

test("the form takes no broken address and tries the user name as it is saved", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [], password: "right" } });
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find((part) => part.textContent!.startsWith(text))!;
  const input = (hint: string) => document.querySelector(`input[placeholder="${hint}"]`);
  const count = listServers().length;
  await page.press(button("Connect a Suwayomi server"));
  for (const typed of ["http://bad host", "http://me:word@bad host"]) {
    await page.fill(input("http://localhost:4567"), typed);
    for (const press of ["Test connection", "Add server"]) {
      await page.press(button(press));
      assert.match(document.body.textContent!, /Enter a valid http/, `${press} ${typed}`);
    }
    assert.equal(listServers().length, count);
  }
  await page.fill(input("http://localhost:4567"), "http://a.test");
  await page.press(button("This server needs"));
  await page.fill(input("Username"), " me ");
  await page.fill(input("Password"), "right");
  await page.press(button("Test connection"));
  assert.match(document.body.textContent!, /Connected/);
  assert.ok(!document.body.textContent!.includes("Enter a valid http"));
});

const removeButton = (address: string) =>
  document.querySelector<HTMLButtonElement>(`button[aria-label="Remove ${address}"]`);
const rowOf = (address: string) =>
  removeButton(address)!.parentElement!.parentElement!.textContent!;
const notice = () => document.querySelector('[role="status"]');
/** A text without the marks that keep a name apart from the words around it. */
const plain = (text: string) => text.replace(/[\u2068\u2069]/g, "");
/** What a screen reader adds to the name of a button. */
const describes = (button: Element) =>
  (button.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => plain(document.getElementById(id)?.textContent ?? ""))
    .join(" ");

test("each repository says how many extensions it has and how many are installed", async (t) => {
  const brings = { [one]: 1240, [two]: 3 };
  const server: Server = { stores: [one, two], brings, installs: { [one]: 6, [two]: 0 } };
  await openPage(t, { "a.test": server });
  const first = removeButton(one)!;
  assert.match(rowOf(one), /1240 extensions · 6 installed/);
  assert.match(describes(first), /^6 installed extensions may get no more updates/);
  const second = removeButton(two)!;
  assert.match(rowOf(two), /3 extensions$/);
  assert.equal(second.getAttribute("aria-describedby"), null, "nothing installed is affected");
});

test("no numbers are shown for extensions that could not be read", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one], leavesOut: "extensions" } });
  assert.deepEqual(page.repos(), [one]);
  assert.doesNotMatch(rowOf(one), /extension|installed/);
});

test("old numbers are not shown once the extensions could not be read again", async (t) => {
  const server: Server = { stores: [one] };
  const page = await openPage(t, { "a.test": server });
  assert.match(rowOf(one), /1 installed/);
  server.offline = true;
  await page.press(document.querySelector('button[aria-label="Refresh extensions"]')!);
  assert.deepEqual(page.repos(), [one]);
  assert.doesNotMatch(rowOf(one), /installed/);
});

test("a removal is offered to be undone although the list could not be read again", async (t) => {
  const server: Server = { stores: [one, two] };
  const page = await openPage(t, { "a.test": server });
  server.refuses = "extensionStores";
  await page.remove(one);
  assert.deepEqual([server.stores, page.repos()], [[two], [two]]);
  assert.ok(notice());
  server.refuses = undefined;
  await page.press(notice()!.querySelector("button")!);
  assert.deepEqual([...page.repos()].sort(), [one, two]);
});

test("the keyboard stays in the panel after a removal and after it was undone", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one, two] } });
  await act(() => removeButton(one)!.focus());
  await page.remove(one);
  const undo = notice()!.querySelector("button")!;
  assert.ok(document.activeElement === undo, "the next key can undo it");
  assert.match(describes(undo), new RegExp(`Removed ${one}`), "it says what comes back");
  await page.press(undo);
  assert.ok(document.activeElement !== document.body);
  assert.ok(document.activeElement!.contains(removeButton(one)));
});

test("the only repository can be put back without losing the keyboard's place", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one] } });
  await page.remove(one);
  await page.press(notice()!.querySelector("button")!);
  const held = document.activeElement!;
  assert.ok(held !== document.body && held.contains(removeButton(one)));
  assert.ok(held.contains(page.field()), "it is there also while no repository is listed");
  assert.match(held.className, /focus-visible:outline-2/, "one sees where the keyboard is");
  assert.doesNotMatch(held.className, /outline-none/);
});

test("an offer to undo takes the keyboard only once", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one] } });
  await page.remove(one);
  page.field()!.focus();
  await page.add(two);
  assert.ok(notice(), "the removal can still be undone");
  assert.ok(document.activeElement === page.field(), "the field that was used keeps it");
});

test("a name in another script does not mix with the words around it", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one] } });
  const row = removeButton(one)!.parentElement!.parentElement!;
  assert.deepEqual(
    [...row.querySelectorAll("bdi")].map((part) => part.textContent),
    [one, "one.test"],
  );
  await page.remove(one);
  assert.ok(notice()!.textContent!.includes(`Removed \u2068${one}\u2069.`));
});

test("a server that fails over its extensions is asked for them once", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one], newer: true, breaks: true } });
  assert.equal(page.fields.filter((asks) => asks === "a.test extensions").length, 1);
  assert.match(document.body.textContent!, /Could not reach this server/);
});

test("a repository whose name is only spaces goes by its host", async (t) => {
  await openPage(t, { "a.test": { stores: [one], names: { [one]: "   " } } });
  assert.ok(removeButton("one.test"));
  assert.match(rowOf("one.test"), /^one\.test1 extension/, "the host is shown once");
});

for (const calls of ["storeIndexUrl", "repo"] as const)
  test(`the extensions of a repository are counted when the server calls it ${calls}`, async (t) => {
    const server: Server = { stores: [one], brings: { [one]: 4 }, newer: true, calls };
    await openPage(t, { [`${calls.toLowerCase()}.test`]: server });
    assert.match(rowOf(one), /4 extensions · 4 installed/);
  });

test("a repository without a name does not show the key in its address", async (t) => {
  const secret = "https://one.test/list.php?key=abc123";
  await openPage(t, {
    "a.test": { stores: [secret], names: { [secret]: "" }, brings: { [secret]: 0 } },
  });
  assert.ok(removeButton("one.test"));
  assert.ok(!document.body.innerHTML.includes("abc123"));
});

test("only what no other repository brings is said to get no more updates", async (t) => {
  const server: Server = { stores: [one], brings: { [one]: 5 } };
  const page = await openPage(t, { "a.test": server });
  assert.match(describes(removeButton(one)!), /^5 installed/);
  server.left = [one];
  server.brings = { [one]: 2 };
  await page.remove(one);
  assert.match(notice()!.textContent!, /2 installed extensions/);
});

test("an extension that gets no updates already is not said to lose them", async (t) => {
  const brings = { [one]: 5, [two]: 2 };
  const stale = { [one]: 1, [two]: 2 };
  const server: Server = { stores: [one, two], brings, installs: { [one]: 3 }, stale };
  const page = await openPage(t, { "a.test": server });
  assert.match(rowOf(one), /5 extensions · 3 installed/);
  assert.match(describes(removeButton(one)!), /^2 installed extensions/);
  assert.match(rowOf(two), /2 extensions · 2 installed/);
  assert.equal(removeButton(two)!.getAttribute("aria-describedby"), null);
  server.left = [one, two];
  await page.remove(one);
  assert.match(notice()!.textContent!, /\.2 installed extensions/);
  await page.remove(two);
  assert.doesNotMatch(notice()!.textContent!, /installed/);
});

test("a removal counts what is left also when the extensions were not known before it", async (t) => {
  const server: Server = { stores: [one], brings: { [one]: 3 }, leavesOut: "extensions" };
  const page = await openPage(t, { "a.test": server });
  assert.doesNotMatch(rowOf(one), /installed/);
  server.leavesOut = undefined;
  server.left = [one];
  await page.remove(one);
  assert.match(notice()!.textContent!, /3 installed extensions/);
});

test("a removal stops counting what was uninstalled or came to another repository", async (t) => {
  const server: Server = { stores: [one, two], brings: { [one]: 3 } };
  const page = await openPage(t, { "a.test": server });
  server.left = [one];
  await page.remove(one);
  assert.match(notice()!.textContent!, /3 installed extensions/);
  const refresh = document.querySelector('button[aria-label="Refresh extensions"]')!;
  server.since = { [`${one}#0`]: { installed: false, isInstalled: false } };
  await page.press(refresh);
  assert.match(notice()!.textContent!, /2 installed extensions/);
  server.since[`${one}#1`] = { repo: two };
  await page.press(refresh);
  assert.match(notice()!.textContent!, /1 installed extension/);
});

test("a repository put back is not called one that brings nothing new", async (t) => {
  const server: Server = { stores: [one], brings: { [one]: 0 } };
  const page = await openPage(t, { "a.test": server });
  await page.remove(one);
  await page.press(notice()!.querySelector("button")!);
  assert.deepEqual([page.repos(), page.alerts().length], [[one], 0]);
  await page.remove(one);
  server.refuses = "fetchExtensions";
  await page.press(notice()!.querySelector("button")!);
  assert.match((await complaint(page)).textContent!, /could not be read/);
});

test("a repository that came back and was removed elsewhere is not offered", async (t) => {
  const server: Server = { stores: [one] };
  const page = await openPage(t, { "a.test": server });
  await page.remove(one);
  await page.add(one);
  server.stores = [];
  await page.add(two);
  assert.deepEqual([page.repos(), notice() === null], [[two], true]);
});

test("the keyboard stays where the person moved it during a removal", async (t) => {
  const server: Server = { stores: [one] };
  const page = await openPage(t, { "a.test": server });
  for (const press of [
    () => page.remove(one),
    () => page.press(notice()!.querySelector("button")!),
  ]) {
    let release!: () => void;
    server.waits = new Promise((resolve) => (release = resolve));
    await press();
    page.field()!.focus();
    await page.change(release);
    assert.ok(document.activeElement === page.field());
  }
  assert.deepEqual(page.repos(), [one]);
});

test("a removal whose answer got lost can be undone once the list shows it", async (t) => {
  const server: Server = { stores: [one, two], loses: "removeExtensionStore" };
  const page = await openPage(t, { "a.test": server });
  await page.remove(one);
  assert.deepEqual(page.repos(), [two]);
  assert.match(plain(notice()?.textContent ?? ""), new RegExp(`Removed ${one}`));
  assert.ok(notice()!.contains(document.activeElement), "the next key can undo it");
  await page.press(notice()!.querySelector("button")!);
  assert.deepEqual([...page.repos()].sort(), [one, two]);
});

test("a search among the extensions leaves the numbers of a repository alone", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one], brings: { [one]: 4 } } });
  const search = document.querySelector('input[placeholder="Search extensions"]');
  await page.change(() => page.fill(search, "nothing is called this"));
  assert.match(document.body.textContent!, /No extensions match/);
  assert.match(rowOf(one), /4 extensions · 4 installed/);
});

test("no other change can be started while one is going on", async (t) => {
  const server: Server = { stores: [one, two] };
  const page = await openPage(t, { "a.test": server });
  await page.remove(one);
  let release!: () => void;
  server.waits = new Promise((resolve) => (release = resolve));
  await page.add("https://three.test/index.json");
  assert.deepEqual(
    [removeButton(two)!.disabled, notice()!.querySelector("button")!.disabled],
    [true, true],
  );
  await page.change(release);
  assert.equal(removeButton(two)!.disabled, false);
});

test("a later change does not take the keyboard for an earlier removal", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [one] } });
  await page.remove(one);
  await act(() => (document.activeElement as HTMLElement).blur());
  await page.add("no address");
  assert.ok(document.activeElement === document.body);
});

test("a removed repository can be put back", async (t) => {
  const server: Server = { stores: [one, two], brings: { [one]: 9 }, installs: { [one]: 2 } };
  const page = await openPage(t, { "a.test": server });
  assert.equal(notice() === null, true);
  server.left = [one];
  await page.remove(one);
  assert.deepEqual(page.repos(), [two]);
  assert.ok(plain(notice()!.textContent!).includes(`Removed ${one}.`));
  assert.match(notice()!.textContent!, /2 installed extensions/);
  server.left = [];
  await page.press(notice()!.querySelector("button")!);
  assert.deepEqual([page.repos(), notice() === null, page.alerts().length], [[one, two], true, 0]);
});

test("a repository is put back under the address the server kept it", async (t) => {
  const odd = "https://one.test/list.php?key=1";
  const server: Server = { stores: [odd] };
  const page = await openPage(t, { "a.test": server });
  await page.press(removeButton(odd)!);
  assert.deepEqual(server.stores, []);
  await page.press(notice()!.querySelector("button")!);
  assert.deepEqual([server.stores, notice() === null], [[odd], true]);
});

test("a repository that cannot be put back can be tried again", async (t) => {
  const server: Server = { stores: [one] };
  const page = await openPage(t, { "a.test": server });
  await page.remove(one);
  server.offline = true;
  await page.press(notice()!.querySelector("button")!);
  assert.equal(page.alerts().length, 1);
  server.offline = false;
  await page.press(notice()!.querySelector("button")!);
  assert.deepEqual([page.repos(), notice() === null, page.alerts().length], [[one], true, 0]);
});

test("nothing is said about updates when no extension was installed", async (t) => {
  const server: Server = { stores: [one], installs: { [one]: 0 } };
  const page = await openPage(t, { "a.test": server });
  await page.remove(one);
  assert.match(notice()!.textContent!, /Removed/);
  assert.doesNotMatch(notice()!.textContent!, /installed/);
});

test("a repository that is back is not offered again", async (t) => {
  const server: Server = { stores: [one] };
  const page = await openPage(t, { "a.test": server });
  await page.remove(one);
  await page.add(one);
  assert.deepEqual([page.repos(), notice() === null], [[one], true], "added by hand");
  await page.remove(one);
  server.refuses = "extensionStores";
  await page.press(notice()!.querySelector("button")!);
  assert.deepEqual(
    [server.stores, notice() === null],
    [[one], true],
    "the list could not be read again",
  );
});

test("a refused removal leaves the offer for the one before", async (t) => {
  const server: Server = { stores: [one, two] };
  const page = await openPage(t, { "a.test": server });
  await page.remove(one);
  server.refuses = "removeExtensionStore";
  await page.remove(two);
  await page.press(notice()!.querySelector("button")!);
  assert.deepEqual([...server.stores].sort(), [one, two]);
});

test("only the last removal that worked is offered to be undone", async (t) => {
  const server: Server = { stores: [one, two], refuses: "removeExtensionStore" };
  const page = await openPage(t, { "a.test": server, "b.test": { stores: [] } });
  await page.remove(one);
  assert.equal(notice() === null, true, "a refused one took nothing away");
  server.refuses = undefined;
  await page.remove(one);
  await page.remove(two);
  await page.press(notice()!.querySelector("button")!);
  assert.deepEqual(page.repos(), [two]);
  await page.remove(two);
  await page.use("b.test");
  assert.equal(notice() === null, true, "another server has nothing to put back");
});

test("a server that could not be removed comes back into the list", async (t) => {
  const page = await openPage(t, { "a.test": { stores: [] } });
  const button = () => document.querySelector('[aria-label="Remove a.test"]');
  const full = t.mock.method(window.Storage.prototype, "setItem", () => {
    throw new Error("full");
  });
  await page.press(button()!);
  assert.ok(button());
  assert.ok(!button()!.closest(".opacity-0"), "it is shown again");
  full.mock.restore();
  await page.press(button()!);
  assert.ok(!button());
});
