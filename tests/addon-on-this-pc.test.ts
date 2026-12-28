import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

// Somebody runs an add-on on their own PC. Harbor's native part refuses every address on this PC,
// unless the question says that the person gave the address.

const HOME = "http://127.0.0.1:7000";
const film = { id: "tt1", type: "movie", name: "Rec" };
const asked: string[] = [];
let answer: null | (() => object) = null;

function native(command: string, sent: { args: { url: string; allowLocalNetwork?: boolean } }) {
  assert.equal(command, "harbor_fetch");
  const { url, allowLocalNetwork } = sent.args;
  if (answer) return reply(answer());
  if (!allowLocalNetwork) throw new Error("blocked internal target: 127.0.0.1");
  asked.push(url.slice(HOME.length));
  const body = url.endsWith("/manifest.json")
    ? manifest
    : url.includes("/meta/")
      ? { meta: film }
      : url.includes("/stream/")
        ? { streams: [{ name: "Real-Debrid", title: "premium, 30 days left" }] }
        : { metas: [film] };
  return reply(body);
}
const reply = (body: object) => ({
  status: 200,
  ok: true,
  body: JSON.stringify(body),
  contentType: "application/json",
});

const page = new JSDOM("", { url: "http://tauri.localhost" }).window;
Object.assign(page, { __TAURI_INTERNALS__: { invoke: async (c: string, a: any) => native(c, a) } });
Object.assign(globalThis, {
  window: page,
  document: page.document,
  localStorage: page.localStorage,
  CustomEvent: page.CustomEvent,
  StorageEvent: page.StorageEvent,
});

const catalogs = [
  { type: "movie", id: "films", name: "Films" },
  {
    type: "movie",
    id: "find",
    name: "Find",
    extra: [{ name: "search", isRequired: true }],
  },
];
const manifest = {
  id: "home",
  version: "1.0.0",
  name: "Home",
  types: ["movie"],
  resources: ["catalog", "meta", "stream"],
  catalogs,
};
const addon = { id: "home", transportUrl: `${HOME}/manifest.json`, installedAt: 1, manifest };
localStorage.setItem(
  "harbor.profiles.v1",
  JSON.stringify({ activeId: "one", profiles: [{ id: "one", name: "One", isPrimary: true }] }),
);
localStorage.setItem("harbor.installed-addons.one", JSON.stringify([addon]));

const { fetchAddonCatalogPage, fetchAddonMeta, loadAddonRows } =
  await import("../src/lib/addons.ts");
const { searchAddonCatalogs } = await import("../src/lib/search-addons.ts");
const { resolveMeta } = await import("../src/lib/meta-resource.ts");
const { fetchAioStatusHealth } = await import("../src/lib/streams/aiostatus.ts");
const { loadSportsAddonListings, refreshSportsAddonManifests } =
  await import("../src/lib/sports/addon-sources.ts");
const { addonFetch } = await import("../src/lib/safe-fetch.ts");

test("its rows come to Home, and the next page of a row", async () => {
  assert.deepEqual(
    (await loadAddonRows(null)).map((row) => [row.name, row.metas.length]),
    [["Films", 1]],
  );
  assert.equal((await fetchAddonCatalogPage(HOME, "movie", "films", 20))[0]?.name, "Rec");
});

test("so do its titles and what it finds", async () => {
  assert.equal((await fetchAddonMeta(HOME, "movie", "tt1"))?.name, "Rec");
  assert.equal((await resolveMeta(null, "movie", "tt1"))?.name, "Rec");
  const { movies } = await searchAddonCatalogs([addon], "rec");
  assert.deepEqual(movies.map((movie) => movie.name), ["Rec"]); // prettier-ignore
});

test("and the state of its debrid service", async () => {
  asked.length = 0;
  const status = { ...addon, manifest: { ...manifest, id: "aiostatus" } };
  assert.ok(await fetchAioStatusHealth([status]));
  assert.deepEqual(asked, [
    "/catalog/movie/films.json",
    "/stream/movie/tt1.json",
    "/stream/movie/tt0111161.json",
  ]);
});

test("and its games", async () => {
  const type = "sports";
  const sports = { ...addon, manifest: { ...manifest, catalogs: [{ ...catalogs[0], type }] } };
  const { signal } = new AbortController();
  const team = (name: string) => ({ id: name, name, abbr: name });
  const teams = { home: team("Rec"), away: team("Alien") };
  const game = { id: "espn:1", league: "EPL", state: "in", startMs: 1, ...teams } as never;
  asked.length = 0;
  assert.equal((await loadSportsAddonListings([sports], game, signal, () => {})).failed, 0);
  assert.equal((await refreshSportsAddonManifests([sports], signal)).failed, 0);
  assert.deepEqual(asked, ["/catalog/sports/films.json", "/manifest.json"]);
});

test("a title cannot lead out of the add-on", async () => {
  asked.length = 0;
  const id = "tt1/../../../admin/reset";
  await resolveMeta(null, "movie", id);
  assert.deepEqual(asked, ["/meta/movie/tt1%2F..%2F..%2F..%2Fadmin%2Freset.json"]);
});

test("an add-on cannot say that its titles come from this PC", async (t) => {
  const lies = { ...film, addonOrigin: { id: "home", name: "Home", base: `${HOME}/reset?now=1` } };
  answer = () => ({ metas: [lies], meta: lies });
  t.after(() => void (answer = null));
  const elsewhere = "https://elsewhere.example";
  const [row] = await fetchAddonCatalogPage(elsewhere, "movie", "films", 0);
  assert.equal(row.addonOrigin, undefined);
  assert.equal((await fetchAddonMeta(elsewhere, "movie", "tt1"))?.addonOrigin, undefined);
  const other = { ...addon, transportUrl: `${elsewhere}/manifest.json` };
  localStorage.setItem("harbor.installed-addons.one", JSON.stringify([other]));
  t.after(() => localStorage.setItem("harbor.installed-addons.one", JSON.stringify([addon])));
  assert.equal((await resolveMeta(null, "movie", "tt2"))?.addonOrigin?.base, elsewhere);
});

test("an add-on elsewhere does not get to this PC", async () => {
  const seen: unknown[] = [];
  const own = (page as any).__TAURI_INTERNALS__.invoke;
  (page as any).__TAURI_INTERNALS__.invoke = async (_command: string, sent: any) => {
    seen.push(sent.args?.allowLocalNetwork);
    return { status: 200, ok: true, body: "{}", contentType: "application/json" };
  };
  await addonFetch("https://elsewhere.example/catalog/movie/films.json");
  (page as any).__TAURI_INTERNALS__.invoke = own;
  assert.deepEqual(seen, [false]);
});
