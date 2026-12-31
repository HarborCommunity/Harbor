import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { openHarbor } from "./helpers/harbor-page.tsx";
import { act } from "./helpers/picker-dom.tsx";

const { localCwEntry, saveLocalCw } = await import("@/lib/local-cw");
const { originOf, withSavedOrigin } = await import("@/lib/title-origin");
const { isAdultTitle, onlyNameKnown, titleLookupNeeded } =
  await import("@/lib/streams/title-imdb-lookup");
const { useView } = await import("@/lib/view");

const addonOrigin = { id: "mx", name: "MX" };
const shogun = { id: "mx:507:shogun", type: "series" as const, name: "Shogun" };
const listed = { ...shogun, releaseInfo: "2024", addonOrigin };
const resumed = { type: "series" as const, positionMs: 1, durationMs: 9, t: 1 };

beforeEach(() => localStorage.clear());

test("what tells an addon's title from its namesakes is kept without the address of the addon", () => {
  const base = "https://mx.example/secret-key";
  const origin = originOf({ ...listed, addonOrigin: { ...addonOrigin, base } });
  assert.equal(origin?.releaseInfo, "2024");
  assert.equal(origin?.addonOrigin.id, "mx");
  assert.doesNotMatch(JSON.stringify(origin), /secret-key/);
  const dated = { ...shogun, addonOrigin, releaseInfo: "Ended", released: "2024-02-27" };
  assert.equal(originOf(dated)?.releaseInfo, "2024-02-27");
  assert.equal(originOf({ ...listed, imdb_id: "tt2788316" })?.imdb_id, "tt2788316");
  assert.equal(originOf(shogun), undefined);
  assert.equal(originOf({ ...listed, id: "tt2788316" }), undefined);
});

test("a title without its addon gets back what was kept when it was played", () => {
  saveLocalCw({ ...resumed, id: shogun.id, name: "Shogun", origin: originOf(listed) });
  const back = withSavedOrigin(shogun);
  assert.equal(back.releaseInfo, "2024");
  assert.equal(back.addonOrigin?.id, "mx");
  assert.equal(withSavedOrigin({ ...shogun, releaseInfo: "1980" }).releaseInfo, "1980");
  const other = { ...listed, releaseInfo: "1999" };
  assert.equal(withSavedOrigin(other), other);
  const unknown = { ...shogun, id: "mx:1:other" };
  assert.equal(withSavedOrigin(unknown), unknown);
});

test("a later entry that does not know the addon leaves it with the title", () => {
  const origin = originOf(listed);
  saveLocalCw({ ...resumed, id: shogun.id, name: "Shogun", origin });
  saveLocalCw({ ...resumed, id: shogun.id, name: "Shogun", episode: 4 });
  assert.equal(localCwEntry(shogun.id)?.episode, 4);
  assert.equal(localCwEntry(shogun.id)?.origin?.releaseInfo, "2024");
});

test("a film gets nothing that was kept of a series with the same id, nor the other way round", () => {
  const film = { ...shogun, type: "movie" as const };
  const origin = originOf({ ...listed, imdb_id: "tt2788316" });
  saveLocalCw({ ...resumed, id: shogun.id, name: "Shogun", origin });
  assert.equal(withSavedOrigin(film), film);
  assert.equal(withSavedOrigin({ ...shogun, type: "anime" }).imdb_id, "tt2788316");
  saveLocalCw({ ...resumed, type: "movie", id: shogun.id, name: "Shogun" });
  assert.equal(localCwEntry(shogun.id)?.type, "movie");
  assert.equal(localCwEntry(shogun.id)?.origin, undefined);
  saveLocalCw({ ...resumed, type: "movie", id: shogun.id, name: "Shogun", origin });
  assert.equal(withSavedOrigin(shogun), shogun);
});

test("a resumed title is still known as an adult one, so its name is not searched for", () => {
  const imdbOnly = {
    transportUrl: "https://a.example/manifest.json",
    manifest: { id: "a", name: "A", resources: ["stream"], types: ["series"], idPrefixes: ["tt"] },
  };
  const open = (adult?: boolean) => {
    saveLocalCw({
      ...resumed,
      id: shogun.id,
      name: "Shogun",
      origin: originOf({ ...listed, adult }),
    });
    return titleLookupNeeded(withSavedOrigin(shogun), [imdbOnly]);
  };
  assert.equal(open(), true);
  assert.equal(open(true), false);
  saveLocalCw({ ...resumed, id: shogun.id, name: "Shogun", origin: originOf(listed) });
  assert.equal(withSavedOrigin({ ...shogun, adult: true }).adult, true, "the card may know it too");
});

test("the picker and the player open a resumed title as the one that was played", async (t) => {
  let view!: ReturnType<typeof useView>;
  function Probe() {
    view = useView();
    return null;
  }
  const page = await openHarbor(<Probe />, () => {
    saveLocalCw({ ...resumed, id: shogun.id, name: "Shogun", origin: originOf(listed) });
  });
  t.after(page.unmount);
  await act(() => view.openPicker(shogun, { season: 1, episode: 3 }));
  assert.equal(view.picker?.meta.releaseInfo, "2024");
  assert.equal(view.picker?.meta.addonOrigin?.id, "mx");
  await act(() => view.openPlayer({ meta: shogun, url: "https://a.example/1.mkv", title: "" }));
  assert.equal(view.player?.meta.releaseInfo, "2024");
  assert.equal(view.player?.meta.addonOrigin?.id, "mx");
});

test("a resumed title with a TMDB id keeps its year, so more than its name is known", () => {
  const known = { id: "tmdb:tv:126308", type: "series" as const, name: "Shogun" };
  const origin = originOf({ ...known, releaseInfo: "2024", adult: false });
  saveLocalCw({ ...resumed, id: known.id, name: "Shogun", origin });
  const back = withSavedOrigin(known);
  assert.equal(back.releaseInfo, "2024");
  assert.equal(onlyNameKnown(back), false);
  assert.equal(back.addonOrigin, undefined);
  assert.equal(originOf(known), undefined, "there is nothing to keep");
  assert.equal(originOf({ ...known, id: "tvdb:1", releaseInfo: "2024" }), undefined);
});

test("a resumed title with a TMDB id still names the addon that listed it, which may be an adult one", () => {
  const known = { id: "tmdb:movie:5", type: "movie" as const, name: "Dune" };
  const base = "https://mx.example/secret-key";
  const origin = originOf({ ...known, addonOrigin: { ...addonOrigin, base } });
  assert.doesNotMatch(JSON.stringify(origin), /secret-key/);
  saveLocalCw({ ...resumed, type: "movie", id: known.id, name: "Dune", origin });
  const adult = {
    transportUrl: `${base}/manifest.json`,
    manifest: { id: "mx", name: "MX", behaviorHints: { adult: true } },
  };
  assert.equal(isAdultTitle(withSavedOrigin(known), [adult]), true);
});
