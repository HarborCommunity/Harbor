import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { Addon } from "../src/lib/addons.ts";
import { inNuvio, signedIn } from "./helpers/addon-accounts.ts";

// Add-ons are made by many people. "resources: [isOn ? {...} : null]" is quickly written, and JSON makes a
// null of it. One such gap takes nobody else's sources or titles with it.
const { addonAccepts, fetchCatalogRow, getUserAddonsRaw, loadAddonCatalogPage } =
  await import("../src/lib/addons.ts");
const { fetchManifestAt, loadInstalled } = await import("../src/lib/addon-store.ts");
const { fetchNuvioAddons } = await import("../src/lib/nuvio/nuvio-sync.ts");
const { fetchCommunityAddons } = await import("../src/lib/addons-store/community.ts");
const { topMovies } = await import("../src/lib/cinemeta.ts");
const { declaresStream } = await import("../src/lib/streams/addon-priority.ts");

const manifest = { id: "gap", name: "Gap", types: ["movie"], idPrefixes: ["tt"] };
const can = (...resources: string[]) =>
  ({
    transportUrl: "https://gap.example/manifest.json",
    manifest: { ...manifest, resources },
  }) as never;
const film = { id: "tt1", type: "movie", name: "One" };
const other = { id: "tt2", type: "movie", name: "Two" };

/** Every question gets this answer. */
function answers(t: TestContext, answer: unknown) {
  signedIn();
  const own = globalThis.fetch;
  t.after(() => void (globalThis.fetch = own));
  globalThis.fetch = (async () => Response.json(answer)) as typeof fetch;
}
const names = (list: { name: string }[]) => list.map(({ name }) => name);

const GAPS = {
  ...manifest,
  resources: [null, "stream", { name: "subtitles", types: ["movie"], idPrefixes: [null, "tt"] }],
  catalogs: [null, { type: "movie", id: "row", name: "Row", extra: [null, { name: "search" }] }],
};
const url = "https://gap.example/manifest.json";
const one = () => ({ transportUrl: url, manifest: structuredClone(GAPS) }) as never;
type Told = Addon["manifest"] | undefined;
/** The ways an add-on comes into Harbor, each with what Harbor then has of it. */
const DOORS: Record<string, () => Promise<Told>> = {
  "the Stremio account": async () => {
    signedIn().list = [one()];
    return (await getUserAddonsRaw("made-up"))?.[0]?.manifest;
  },
  "this PC": async () => {
    signedIn();
    localStorage.setItem("harbor.installed-addons.one", JSON.stringify([null, one()]));
    return loadInstalled()[0]?.manifest;
  },
  "its own address": async () => {
    signedIn();
    globalThis.fetch = (async () => Response.json(GAPS)) as typeof fetch;
    return fetchManifestAt(url);
  },
  "what is kept of a Nuvio account": async () => {
    inNuvio(["gap"], []);
    localStorage.setItem(`harbor.nuvio.manifest_cache.v1.${url}`, JSON.stringify(GAPS));
    return (await fetchNuvioAddons()).find((addon) => addon.transportUrl === url)?.manifest;
  },
};
for (const [door, comes] of Object.entries(DOORS))
  test(`an add-on with gaps has none any more, from ${door}`, async (t) => {
    const own = globalThis.fetch;
    t.after(() => void (globalThis.fetch = own));
    const told = await comes();
    assert.ok(told);
    assert.equal(JSON.stringify([told.resources, told.catalogs]).includes("null"), false);
    const addon = { transportUrl: url, manifest: told };
    for (const [resource, id, expected] of [
      ["stream", "tt1", true],
      ["subtitles", "tt1", true],
      ["subtitles", "kitsu:1", false],
    ] as const)
      assert.equal(addonAccepts(addon, resource, "movie", id), expected);
    assert.equal(declaresStream(addon), true);
  });

test("a row with an empty entry keeps its other titles", async (t) => {
  answers(t, { metas: [film, null, {}, other] });
  const row = await fetchCatalogRow(can(), { type: "movie", id: "row", name: "Row" });
  assert.deepEqual(names(row.value!.metas), ["One", "Two"]);
  const page = await loadAddonCatalogPage("https://gap.example", "movie", "row", 0);
  assert.deepEqual([names(page.metas), page.failed], [["One", "Two"], false]);
});

test("so does a row of Cinemeta", async (t) => {
  answers(t, { metas: [null, film, other] });
  assert.deepEqual(names(await topMovies()), ["One", "Two"]);
});

test("the page of add-ons comes with an empty entry in a list, and with no list at all", async (t) => {
  answers(t, { addons: [null, { manifest }, {}] });
  assert.deepEqual(
    (await fetchCommunityAddons()).map((addon) => addon.manifest.id),
    ["gap"],
  );
  answers(t, { addons: "none today" });
  assert.deepEqual(await fetchCommunityAddons(), []);
});

test("and so does a search", async (t) => {
  const { createAddonSearchCatalogReader } = await import("../src/lib/search-addons.ts");
  const { searchCinemeta } = await import("../src/lib/search.ts");
  answers(t, { metas: [null, film] });
  const found = await createAddonSearchCatalogReader()("https://gap.example/search.json");
  assert.deepEqual(names(found!), ["One"]);
  assert.deepEqual(names((await searchCinemeta("one")).movies), ["One"]);
});

test("an empty entry among sources or subtitles costs nobody anything", async (t) => {
  const { fetchAddonStreams } = await import("../src/lib/streams/addons.ts");
  const { searchAddons } = await import("../src/lib/subtitles/providers/addons.ts");
  answers(t, { streams: [null, { url: "https://films.example/1.mp4", title: "One" }] });
  const asked = { type: "movie", ids: ["tt1"] } as never;
  const sources = await fetchAddonStreams([can("stream")], asked, new AbortController().signal);
  assert.equal(JSON.stringify(sources).includes("films.example/1.mp4"), true);
  answers(t, { subtitles: [null, { id: "1", url: "https://texts.example/1.srt", lang: "eng" }] });
  const query = { type: "movie", id: "tt1", imdbId: "tt1" } as never;
  const texts = await searchAddons([can("subtitles")], query, 2_000);
  assert.equal(JSON.stringify(texts).includes("texts.example/1.srt"), true);
});
