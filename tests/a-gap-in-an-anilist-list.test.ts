import "./helpers/picker-dom.tsx";
import assert from "node:assert/strict";
import test, { beforeEach, type TestContext } from "node:test";

// AniList may leave an entry, the title of an entry or a whole list empty: its own description allows it.

const anime = await import("../src/lib/anilist/lists.ts");
const manga = await import("../src/lib/anilist/manga-lists.ts");
const { fetchEBookListCollection } = await import("../src/lib/ebook/tracking.ts");

beforeEach(() => {
  localStorage.clear();
  anime.resetForProfile();
  manga.resetMangaForProfile();
});

const entry = (id: number, format = "TV") => ({
  ...{ id, status: "CURRENT", progress: 1, progressVolumes: 0 },
  media: { id, format, title: { english: `Title ${id}` }, coverImage: {}, genres: [] },
});
const lost = (id: number) => ({ ...entry(id), media: null });
const list = (status: string, entries: unknown) => ({ status, isCustomList: false, entries });
const mine = (entries: unknown) => ({ status: null, name: "Mine", isCustomList: true, entries });

function answers(t: TestContext, ...lists: unknown[]) {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: { MediaListCollection: { lists } } }),
  );
}
const ids = (groups: { entries: { media: { id: number } }[] }[] | null) =>
  groups?.map(({ entries }) => entries.map(({ media }) => media.id));

const LISTS = [
  ["anime", anime.fetchMediaListCollection, anime.readCachedCollection, anime.resetForProfile],
  [
    "manga",
    manga.fetchMangaListCollection,
    manga.readCachedMangaCollection,
    manga.resetMangaForProfile,
  ],
] as const;
for (const [kind, ask, kept, startAgain] of LISTS) {
  test(`an entry without its title hides no other ${kind}`, async (t) => {
    answers(t, list("CURRENT", [entry(1), null, lost(2), entry(3)]), mine([lost(2), entry(3)]));
    assert.deepEqual(ids(await ask(1)), [[1, 3], [3]]);
  });

  test(`an answer that leaves out a whole list of ${kind} does not take the place of the kept one`, async (t) => {
    answers(t, list("CURRENT", [entry(1)]), list("COMPLETED", [entry(2)]));
    await ask(2);
    for (const gap of [null, list("COMPLETED", null)]) {
      answers(t, list("CURRENT", [entry(1)]), gap);
      await assert.rejects(ask(2), /left out a list/);
      startAgain();
      assert.deepEqual(ids(kept(2)), [[1], [2]]);
    }
  });

  test(`a kept list of ${kind} with such an entry in it can be read`, async (t) => {
    answers(t, list("CURRENT", [entry(1), entry(2)]));
    await ask(3);
    const key = Object.keys(localStorage).find((name) => localStorage[name].includes("Title 2"))!;
    const old = JSON.parse(localStorage.getItem(key)!);
    old.groups[0].entries[0].media = null;
    localStorage.setItem(key, JSON.stringify(old));
    startAgain();
    assert.deepEqual(ids(kept(3)), [[2]]);
  });
}

test("an entry without its title hides no other book", async (t) => {
  answers(t, list("CURRENT", [entry(1, "NOVEL"), lost(2), entry(3, "NOVEL")]));
  const [group] = await fetchEBookListCollection(1);
  const shown = group.entries.map(({ tracking }) => tracking.entryId);
  assert.deepEqual(shown, [1, 3]);
});
