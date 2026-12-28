import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";

// The progress of a chapter is sent when the page is hidden, so the sources ask for a page.
Object.assign(globalThis, { document: { addEventListener() {} } });

const { loadMangaLangFilter, saveMangaLangFilter } =
  await import("../src/lib/manga/lang-filter.ts");
const { pageHeadersFor, registerServerPageHeaders } =
  await import("../src/lib/manga/plugins/adapter.ts");
const {
  activeMangaSourceId,
  addMangaSource,
  customMangaId,
  listMangaSources,
  setActiveMangaSource,
} = await import("../src/lib/manga/sources.ts");
const { isSuwayomiServerUrl, registerSuwayomiSourceBase, suwayomiAuthFor, suwayomiBaseForSource } =
  await import("../src/lib/manga/sources/suwayomi/auth-registry.ts");
const { addressLogin, credentialFreeBase } =
  await import("../src/lib/manga/sources/suwayomi/base-url.ts");
const { loadSuwayomiSourceOrder, saveSuwayomiSourceOrder } =
  await import("../src/lib/manga/sources/suwayomi/source-order.ts");
const { reconcileSuwayomiServers } =
  await import("../src/lib/manga/sources/suwayomi/server-link.ts");
const { testConnection } = await import("../src/lib/manga/sources/suwayomi/api.ts");
const { configServer } = await import("../src/lib/manga/sources/suwayomi/transport.ts");
const { activeServerId, addServer, listServers, removeServer, setActiveServer, updateServer } =
  await import("../src/views/manga/manga-sources-panel/suwayomi/servers-store.ts");

const SERVERS = "harbor.manga.suwayomi.servers.v1";
const SOURCES = "harbor.manga.sources.v1";
const bob = { username: "bob", password: "bobs-word" };

const basic = (text: string) =>
  `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(text)))}`;
const login = (address: string) => suwayomiAuthFor(`${address}/cover.jpg`);
/** All that Harbor keeps, names included. */
const kept = () =>
  Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
    .map((key) => `${key}=${localStorage.getItem(key)}`)
    .join("\n");
const sourcesAt = (address: string) =>
  listMangaSources().filter((s) => s.baseUrl && credentialFreeBase(s.baseUrl) === address);
/** Has every login read again from what is kept, as a restart does. */
const readAgain = () => addMangaSource("later", "http://later.test");

test("a removed server leaves no login with the one that shares its address", () => {
  localStorage.clear();
  addServer("a", "http://shared.test");
  const b = addServer("b", "http://other.test", bob)!;
  updateServer(b.id, { baseUrl: "http://shared.test" });
  assert.equal(login("http://shared.test"), basic("bob:bobs-word"));
  removeServer(b.id);
  readAgain();
  assert.equal(login("http://shared.test"), undefined);
  assert.ok(!kept().includes("bobs-word"));
  assert.deepEqual(
    sourcesAt("http://shared.test").map((s) => [s.name, s.baseUrl]),
    [["a", "http://shared.test"]],
  );
});

test("a server that moves away leaves the one that shared its address in place", () => {
  localStorage.clear();
  addServer("a", "http://stay.test", { username: "ann", password: "anns-word" });
  const b = addServer("b", "http://go.test", bob)!;
  updateServer(b.id, { baseUrl: "http://stay.test" });
  updateServer(b.id, { baseUrl: "http://gone.test" });
  readAgain();
  assert.equal(login("http://stay.test"), basic("ann:anns-word"));
  assert.equal(login("http://gone.test"), basic("bob:bobs-word"));
  assert.deepEqual(
    sourcesAt("http://stay.test").map((s) => s.name),
    ["a"],
  );
});

const both = "http://both.test";
const ann = { username: "ann", password: "anns-word" };
/** Saves three servers at one address, as an older version may have left them. */
function saveThree() {
  localStorage.clear();
  const saved = [
    { id: "ann", name: "ann", baseUrl: both, auth: ann },
    { id: "bob", name: "bob", baseUrl: both, auth: bob },
    { id: "none", name: "none", baseUrl: both },
  ];
  localStorage.setItem(SERVERS, JSON.stringify(saved));
}

test("two servers at one address: the login of the one in use counts", () => {
  saveThree();
  setActiveServer("bob");
  setActiveServer("ann");
  assert.equal(login(both), basic("ann:anns-word"));
  setActiveMangaSource(sourcesAt(both)[0].id);
  updateServer("bob", { name: "bobby" });
  readAgain();
  assert.equal(login(both), basic("ann:anns-word"), "another one is edited");
  setActiveServer("bob");
  readAgain();
  assert.equal(login(both), basic("bob:bobs-word"), "another one is chosen");
  assert.deepEqual(
    sourcesAt(both).map((s) => s.name),
    ["bobby"],
  );
  assert.equal(activeMangaSourceId(), sourcesAt(both)[0].id);
  setActiveServer("none");
  readAgain();
  assert.ok(login(both), "one without a login takes no other's away");
});

test("the server that takes over from a removed one brings its own login", () => {
  saveThree();
  setActiveServer("bob");
  addServer("else", "http://else.test");
  removeServer(listServers().find((s) => s.name === "else")!.id);
  readAgain();
  assert.equal(login(both), basic("ann:anns-word"));
});

test("a start gives an address the login of the server in use there", () => {
  /** Starts with these sources and says whose login the address then has. */
  const start = (...sources: string[]) => {
    const kind = "suwayomi";
    const id = customMangaId(kind, both);
    const list = sources.map((baseUrl) => ({ id, name: "old", kind, baseUrl }));
    localStorage.setItem(SOURCES, JSON.stringify(list));
    // The sources listed before are remembered, which a start does not have.
    readAgain();
    reconcileSuwayomiServers();
    return sourcesAt(both).map((s) => addressLogin(s.baseUrl)?.username);
  };
  const anns = "http://ann:anns-word@both.test";
  const bobs = "http://bob:bobs-word@both.test";
  saveThree();
  setActiveServer("bob");
  assert.deepEqual(start(), ["bob"], "after a restore");
  assert.deepEqual(start(anns), ["bob"], "the login of another was kept");
  setActiveServer("none");
  assert.deepEqual(start(anns), ["ann"], "the one in use has none");
  addServer("else", "http://else.test");
  assert.deepEqual(start(bobs), ["bob"], "none of them is in use");

  const none = { id: "none", name: "none", baseUrl: both };
  localStorage.setItem(SERVERS, JSON.stringify([none, { ...none, id: "ann", auth: ann }]));
  assert.deepEqual(start(), ["ann"], "a login comes before none");
  const typed = { ...none, id: "typed", baseUrl: bobs };
  localStorage.setItem(SERVERS, JSON.stringify([{ ...none, id: "ann", auth: ann }, typed]));
  setActiveServer("typed");
  assert.deepEqual(start(anns), ["bob"], "its login stands in the address");
});

test("a server that is not saved any more is not the one in use", () => {
  saveThree();
  setActiveServer("gone");
  assert.equal(activeServerId(), "ann");
});

test("choosing a server that has its address to itself leaves the sources as they are", () => {
  localStorage.clear();
  const first = addServer("first", "http://first.test", bob)!;
  addServer("second", "http://second.test");
  const before = localStorage.getItem(SOURCES);
  setActiveServer(first.id);
  assert.equal(localStorage.getItem(SOURCES), before);
});

test("a login typed into the address is kept as the server's login and goes with it", () => {
  localStorage.clear();
  const server = addServer("typed", "http://bob:bobs-word@typed.test")!;
  assert.deepEqual([server.baseUrl, server.auth], ["http://typed.test", bob]);
  assert.equal(login("http://typed.test"), basic("bob:bobs-word"));
  assert.ok(!server.id.includes("bobs-word"));
  updateServer(server.id, { auth: null });
  readAgain();
  assert.equal(login("http://typed.test"), undefined);
  assert.ok(!kept().includes("bobs-word"));

  updateServer(server.id, { baseUrl: "http://bob:bobs-word@typed.test", auth: null });
  assert.equal(login("http://typed.test"), basic("bob:bobs-word"), "typed in while editing");
  const fields = { username: "ann", password: "anns-word" };
  updateServer(server.id, { baseUrl: "http://bob:bobs-word@typed.test", auth: fields });
  assert.equal(login("http://typed.test"), basic("ann:anns-word"), "the fields come first");
});

test("a login in the address of a server saved earlier can be removed as well", () => {
  localStorage.clear();
  const saved = { id: "old", name: "old", baseUrl: "http://bob:bobs-word@old.test" };
  localStorage.setItem(SERVERS, JSON.stringify([saved]));
  assert.deepEqual(
    listServers().map((s) => [s.id, s.baseUrl, s.auth]),
    [["old", "http://old.test", bob]],
  );
  updateServer("old", { name: "renamed" });
  assert.equal(login("http://old.test"), basic("bob:bobs-word"));
  updateServer("old", { auth: null });
  readAgain();
  assert.equal(login("http://old.test"), undefined);
  assert.ok(!kept().includes("bobs-word"));
});

test("an address is the same however it is written", () => {
  for (const typed of [
    "http://CASE.test",
    "http://case.test/",
    "http://case.test:80",
    "http://me:pw@case.test//",
    "http://case.test/api/graphql",
  ]) {
    assert.equal(credentialFreeBase(typed), "http://case.test", typed);
  }
  assert.equal(credentialFreeBase("https://case.test:8443/sub/"), "https://case.test:8443/sub");
  assert.equal(credentialFreeBase("no address"), "no address");

  localStorage.clear();
  const ann = { username: "ann", password: "anns-word" };
  const saved = [
    { id: "ann", name: "ann", baseUrl: "http://SAME.test:80/", auth: ann },
    { id: "bob", name: "bob", baseUrl: "http://same.test", auth: bob },
  ];
  localStorage.setItem(SERVERS, JSON.stringify(saved));
  updateServer("bob", { auth: null });
  assert.equal(login("http://same.test"), basic("ann:anns-word"));
});

test("a server below the address of another does not keep the other's login", () => {
  localStorage.clear();
  const parent = addServer("parent", "http://nest.test", bob)!;
  addServer("child", "http://nest.test/sub");
  assert.equal(login("http://nest.test"), basic("bob:bobs-word"));
  assert.equal(login("http://nest.test/sub"), undefined, "nor is it sent the other's login");
  updateServer(parent.id, { auth: null });
  assert.equal(login("http://nest.test"), undefined);
  assert.equal(login("http://nest.test/sub"), undefined);
});

test("a login works in any script and with a password alone", () => {
  localStorage.clear();
  const greek = { username: "Βασίλης", password: "κωδικός" };
  addServer("greek", "http://greek.test", greek);
  assert.equal(login("http://greek.test"), basic("Βασίλης:κωδικός"));
  readAgain();
  assert.equal(login("http://greek.test"), basic("Βασίλης:κωδικός"));
  addServer("alone", "http://alone.test", { username: "", password: "bobs-word" });
  assert.equal(login("http://alone.test"), basic(":bobs-word"));
  readAgain();
  assert.equal(login("http://alone.test"), basic(":bobs-word"));
  const percent = configServer({ baseUrl: "http://me:50%off@percent.test" });
  assert.deepEqual([percent.base, percent.authHeader], ["http://percent.test", basic("me:50%off")]);
});

test("what is known about a server goes when the last one at its address is removed", () => {
  localStorage.clear();
  const page = "http://bye.test/api/v1/manga/1/chapter/1/page/0";
  const server = addServer("bye", "http://bye.test", bob)!;
  registerSuwayomiSourceBase("77", "http://bye.test");
  registerServerPageHeaders(page, { authorization: basic("bob:bobs-word") });
  updateServer(server.id, { name: "renamed" });
  assert.equal(suwayomiBaseForSource("77"), "http://bye.test", "a new name changes nothing");
  updateServer(server.id, { auth: null });
  assert.equal(pageHeadersFor(page), undefined, "a page read before is asked for without it");
  assert.equal(isSuwayomiServerUrl(page), true);
  removeServer(server.id);
  assert.equal(isSuwayomiServerUrl(page), false);
  assert.equal(suwayomiBaseForSource("77"), undefined);
});

test("a server that cannot be removed from the storage stays whole", (t) => {
  localStorage.clear();
  const server = addServer("stays", "http://stays.test", bob)!;
  const before = kept();
  const write = localStorage.setItem.bind(localStorage);
  t.mock.method(localStorage, "setItem", (key: string, value: string) => {
    if (key === SERVERS) throw new Error("full");
    write(key, value);
  });
  assert.equal(removeServer(server.id), false);
  assert.equal(kept(), before);
  assert.equal(login("http://stays.test"), basic("bob:bobs-word"));
  t.mock.restoreAll();
  assert.equal(removeServer(server.id), true);
  assert.deepEqual(listServers(), []);
});

test("languages and order chosen for a server are kept without its login", () => {
  localStorage.clear();
  const typed = "http://bob:bobs-word@lang.test";
  saveMangaLangFilter(["de"], typed);
  saveSuwayomiSourceOrder(typed, ["2", "1"]);
  assert.ok(!kept().includes("bobs-word"));
  for (const address of ["http://lang.test", "http://lang.test/", typed]) {
    assert.deepEqual(loadMangaLangFilter(address), ["de"], address);
    assert.deepEqual(loadSuwayomiSourceOrder(address), ["2", "1"], address);
  }
  assert.deepEqual(loadMangaLangFilter("http://else.test"), ["*"]);
  assert.deepEqual(loadSuwayomiSourceOrder("http://else.test"), []);
});

const LANGUAGES = "harbor.manga.langfilter.v1";
const ORDER = "harbor.manga.suwayomi-source-order.v1";
let starts = 0;
/** The languages as they are read after a start of Harbor. */
const languagesAfterStart = (): Promise<typeof import("../src/lib/manga/lang-filter.ts")> =>
  import(`../src/lib/manga/lang-filter.ts?start=${(starts += 1)}`);

test("what was chosen under an address with a login is found and moved", async () => {
  localStorage.clear();
  const typed = "http://bob:bobs-word@moved.test";
  localStorage.setItem(`${LANGUAGES}:${typed}`, '["fr"]');
  localStorage.setItem(ORDER, `{"${typed}":["3"]}`);
  const languages = await languagesAfterStart();
  assert.deepEqual(languages.loadMangaLangFilter("http://moved.test"), ["fr"]);
  assert.deepEqual(loadSuwayomiSourceOrder("http://moved.test"), ["3"]);
  assert.ok(!kept().includes("bobs-word"));
  assert.deepEqual(loadSuwayomiSourceOrder("http://moved.test"), ["3"]);
  languages.saveMangaLangFilter(["it"], "http://moved.test");
  assert.deepEqual(languages.loadMangaLangFilter(typed), ["it"], "a newer choice wins");
});

test("a login does not stay where a newer choice is kept as well", async () => {
  const typed = "http://bob:bobs-word@twice.test";
  const saveBoth = () => {
    localStorage.clear();
    localStorage.setItem(`${LANGUAGES}:${typed}`, '["fr"]');
    localStorage.setItem(`${LANGUAGES}:http://twice.test`, '["de"]');
    localStorage.setItem(ORDER, `{"${typed}":["3"],"http://twice.test":["4"]}`);
  };
  saveBoth();
  assert.deepEqual((await languagesAfterStart()).loadMangaLangFilter("http://else.test"), ["*"]);
  assert.deepEqual(loadMangaLangFilter("http://twice.test"), ["de"]);
  assert.deepEqual(loadSuwayomiSourceOrder("http://else.test"), []);
  assert.deepEqual(loadSuwayomiSourceOrder("http://twice.test"), ["4"]);
  assert.ok(!kept().includes("bobs-word"));

  saveBoth();
  localStorage.removeItem(ORDER);
  (await languagesAfterStart()).saveMangaLangFilter(["it"], "http://twice.test");
  assert.ok(!kept().includes("bobs-word"));
  assert.deepEqual(loadMangaLangFilter("http://twice.test"), ["it"]);
});

test("the whole storage is looked through for languages once a start", async (t) => {
  localStorage.clear();
  const { loadMangaLangFilter: load } = await languagesAfterStart();
  localStorage.setItem("something", "else");
  load("http://never.test");
  const looks = t.mock.method(localStorage, "key");
  for (let i = 0; i < 3; i += 1) assert.deepEqual(load("http://never.test"), ["*"]);
  assert.equal(looks.mock.callCount(), 0);
});

test("a changed login leaves the pages of all other servers alone", () => {
  localStorage.clear();
  const ann = { username: "ann", password: "anns-word" };
  const one = addServer("one", "http://host.test/one", bob)!;
  const others = { two: ann, "one/below": ann, same: bob };
  const pageOf = (name: string) => `http://host.test/${name}/api/v1/manga/1/chapter/1/page/0`;
  const sent = (auth: typeof bob) => basic(`${auth.username}:${auth.password}`);
  registerServerPageHeaders(pageOf("one"), { authorization: sent(bob) });
  for (const [name, auth] of Object.entries(others)) {
    addServer(name, `http://host.test/${name}`, auth);
    registerServerPageHeaders(pageOf(name), { authorization: sent(auth) });
  }
  updateServer(one.id, { auth: null });
  assert.equal(pageHeadersFor(pageOf("one")), undefined);
  for (const [name, auth] of Object.entries(others))
    assert.equal(pageHeadersFor(pageOf(name))?.authorization, sent(auth), name);
});

test("a wrong login is not taken for an address without a server", async (t) => {
  const notFound = () => new Response("Not Found", { status: 404 });
  const page = (status: number) => (path: string) =>
    path === "/" ? new Response("", { status }) : notFound();
  // Suwayomi 2.4 hides its interface from a wrong login and refuses only its own page.
  const suwayomi = (path: string, sent: string | null) => {
    if (sent !== basic("bob:bobs-word")) return page(401)(path);
    const about = { name: "Suwayomi-Server", version: "v2.4" };
    return path === "/api/v1/settings/about" ? Response.json(about) : Response.json([]);
  };
  const hosts: Record<string, (path: string, sent: string | null) => Response> = {
    "manga.test": suwayomi,
    "empty.test": notFound,
    "site.test": page(200),
    "closed.test": page(403),
  };
  t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    const { hostname, pathname } = new URL(String(input));
    return hosts[hostname](pathname, new Headers(init?.headers).get("authorization"));
  });
  const reason = async (host: string, auth?: typeof bob) =>
    (await testConnection({ baseUrl: `http://${host}`, auth })).reason;
  assert.equal(await reason("manga.test", { ...bob, password: "wrong" }), "auth");
  assert.equal(await reason("manga.test", bob), undefined);
  for (const host of ["empty.test", "site.test", "closed.test"])
    assert.equal(await reason(host, bob), "not_found", host);
});
