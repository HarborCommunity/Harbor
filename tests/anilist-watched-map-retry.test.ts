import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule } from "./helpers/module-dom.ts";
import { LATER, cacheParts, flaky } from "./helpers/flaky-service.ts";

const list = [
  { entries: [{ status: "CURRENT", progress: 3, media: { id: 7, idMal: null, episodes: 12 } }] },
];
const setUp = (t: any, lists: ReturnType<typeof flaky>, ids = flaky(7)) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const { loadAnilistWatchedMap } = evaluateModule("src/lib/anilist/watched-map.ts", {
    ...cacheParts,
    "./session": { getSession: () => ({ userId: 1 }), subscribeSession: () => {} },
    "./lists": { fetchMediaListCollection: lists.fetch },
    "@/lib/providers/anime-mapping": { kitsuToAnilist: ids.fetch, kitsuToMal: async () => null },
  });
  return async (id: string) => (await loadAnilistWatchedMap([id])).get(id)?.size ?? 0;
};

test("the watched marks of an AniList list come back a minute after a failure", async (t) => {
  const lists = flaky(new Error("offline"), list);
  const watched = setUp(t, lists);
  assert.equal(await watched("anilist:7"), 0);
  assert.equal(await watched("anilist:7"), 0);
  assert.equal(lists.asked.length, 1, "not again within the minute");
  t.mock.timers.tick(LATER);
  assert.equal(await watched("anilist:7"), 3);
});

test("a list that cannot be read again does not take the marks away", async (t) => {
  const watched = setUp(t, flaky(list, new Error("offline")));
  assert.equal(await watched("anilist:7"), 3);
  t.mock.timers.tick(3 * LATER);
  assert.equal(await watched("anilist:7"), 3);
});

test("an anime whose ids did not come is looked up again a minute later", async (t) => {
  const ids = flaky(null, 7);
  const watched = setUp(t, flaky(list), ids);
  assert.equal(await watched("kitsu:1"), 0);
  assert.equal(await watched("kitsu:1"), 0);
  assert.equal(ids.asked.length, 1, "not again within the minute");
  t.mock.timers.tick(LATER);
  assert.equal(await watched("kitsu:1"), 3);
  t.mock.timers.tick(LATER);
  await watched("kitsu:1");
  assert.equal(ids.asked.length, 2, "a known id is kept");
});
