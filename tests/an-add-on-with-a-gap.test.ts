import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { signedIn } from "./helpers/addon-accounts.ts";

// Add-ons are made by many people. "resources: [isOn ? {...} : null]" is quickly written, and JSON makes a
// null of it. One such gap takes nobody else's sources or titles with it.
const { addonAccepts, fetchCatalogRow, loadAddonCatalogPage } =
  await import("../src/lib/addons.ts");
const { fetchCommunityAddons } = await import("../src/lib/addons-store/community.ts");
const { topMovies } = await import("../src/lib/cinemeta.ts");
const { declaresStream } = await import("../src/lib/streams/addon-priority.ts");

const manifest = { id: "gap", name: "Gap", types: ["movie"], idPrefixes: ["tt"] };
const withGap = (...resources: unknown[]) =>
  ({
    transportUrl: "https://gap.example/manifest.json",
    manifest: { ...manifest, resources: [null, ...resources] },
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

test("an add-on with a gap in what it can do is still asked for what it can", () => {
  for (const stream of ["stream", { name: "stream", types: ["movie"] }]) {
    const addon = withGap(stream);
    assert.equal(addonAccepts(addon, "stream", "movie", "tt1"), true);
    assert.equal(addonAccepts(addon, "subtitles", "movie", "tt1"), false);
    assert.equal(declaresStream(addon), true);
  }
  assert.equal(declaresStream(withGap()), false);
});

test("a row with an empty entry keeps its other titles", async (t) => {
  answers(t, { metas: [film, null, {}, other] });
  const row = await fetchCatalogRow(withGap(), { type: "movie", id: "row", name: "Row" });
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

test("sources come from an add-on with gaps, both in what it can do and among its sources", async (t) => {
  const { fetchAddonStreams } = await import("../src/lib/streams/addons.ts");
  const { searchAddons } = await import("../src/lib/subtitles/providers/addons.ts");
  answers(t, { streams: [null, { url: "https://films.example/1.mp4", title: "One" }] });
  const asked = { type: "movie", ids: ["tt1"] } as never;
  const sources = await fetchAddonStreams([withGap("stream")], asked, new AbortController().signal);
  assert.equal(JSON.stringify(sources).includes("films.example/1.mp4"), true);
  answers(t, { subtitles: [null, { id: "1", url: "https://texts.example/1.srt", lang: "eng" }] });
  const query = { type: "movie", id: "tt1", imdbId: "tt1" } as never;
  const texts = await searchAddons([withGap("subtitles")], query, 2_000);
  assert.equal(JSON.stringify(texts).includes("texts.example/1.srt"), true);
});

test("subtitles are asked of everybody in an account that has such an add-on", async () => {
  const { gatherSubtitleAddons } = await import("../src/lib/subtitles/addon-source.ts");
  const other = { transportUrl: "https://texts.example/manifest.json" };
  const texts = { ...manifest, id: "texts", resources: ["subtitles"] };
  signedIn().list = [withGap(), { ...other, manifest: texts }];
  const found = await gatherSubtitleAddons("made-up");
  assert.ok(found.some((addon) => addon.manifest.id === "texts"));
});
