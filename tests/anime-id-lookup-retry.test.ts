import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule } from "./helpers/module-dom.ts";
import {
  FAILURES,
  LATER,
  browser,
  cacheParts,
  flaky,
  json,
  schedulerPart,
} from "./helpers/flaky-service.ts";

/** The service knows these anime: their id at MyAnimeList, and at Kitsu. */
const knows = (kitsu: Record<number, number>) => {
  const asked: number[][] = [];
  const fetch = async (_url: string, { method, body }: { method: string; body: string }) => {
    assert.equal(method, "POST");
    const ids = (JSON.parse(body) as { myanimelist: number }[]).map((entry) => entry.myanimelist);
    asked.push(ids);
    if (ids.length > 100) return new Response("", { status: 400 });
    return Response.json(
      ids.map((id) => (kitsu[id] ? { myanimelist: id, kitsu: kitsu[id] } : null)),
    );
  };
  return { fetch, asked };
};

const lookup = (service: Pick<ReturnType<typeof flaky>, "fetch">) =>
  evaluateModule("src/lib/providers/jikan-cache.ts", {
    ...cacheParts,
    ...schedulerPart,
    "@/lib/idb-cache": {
      evictLocalPrefix: () => {},
      idbCacheGet: async () => null,
      idbCacheScan: async () => {},
    },
    "@/lib/safe-fetch": { safeFetch: service.fetch },
  }).armKitsuIds as (ids: number[]) => Promise<Map<number, number>>;

for (const [name, failure] of FAILURES) {
  test(`an anime's id is asked for again after ${name}, and the failure is not saved`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
    const page = browser(t);
    const service = flaky(failure, json([{ myanimelist: 1, kitsu: 7 }]));
    const ids = lookup(service);
    assert.equal((await ids([1])).size, 0);
    assert.equal((await ids([1])).size, 0);
    assert.equal(service.asked.length, 1, "a dead service is asked once a minute for an anime");
    page.runTimers();
    assert.equal(page.disk("harbor.armcache")?.[1], undefined);
    t.mock.timers.tick(LATER);
    assert.equal((await ids([1])).get(1), 7);
  });
}

test("an anime without an id is not asked for again until the next start", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const page = browser(t);
  const service = knows({});
  const ids = lookup(service);
  await ids([1]);
  t.mock.timers.tick(LATER);
  await ids([1]);
  assert.equal(service.asked.length, 1);
  page.runTimers();
  assert.equal((await lookup(knows({ 1: 7 }))([1])).get(1), 7);
});

test("a none that an earlier version saved is asked for again after a start", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 10_000 });
  browser(t, {
    "harbor.armcache": { 1: { t: 9_000, neg: true }, 2: { t: 9_000 }, 3: { kitsu: 5, t: 9_000 } },
  });
  const service = knows({ 1: 7, 2: 7 });
  assert.deepEqual([...(await lookup(service)([1, 2, 3]))].sort(), [
    [1, 7],
    [2, 7],
    [3, 5],
  ]);
  assert.deepEqual(service.asked, [[1, 2]]);
});

test("a whole list of anime is asked for at once, and each gets its own id", async (t) => {
  browser(t, { "harbor.armcache": { 2: { kitsu: 20, t: Date.now() } } });
  const service = knows({ 1: 10, 3: 30 });
  const ids = lookup(service);
  const first = [[1, 10], [2, 20], [3, 30]]; // prettier-ignore
  assert.deepEqual([...(await ids([4, 3, 2, 1]))].sort(), first);
  assert.deepEqual(service.asked, [[4, 3, 1]]);
  assert.deepEqual([...(await ids([1, 2, 3, 4]))].sort(), first);
  assert.equal(service.asked.length, 1);
});

test("a very long list is asked for in parts, the service takes 100 at a time", async (t) => {
  browser(t);
  const list = Array.from({ length: 230 }, (_, i) => i + 1);
  const service = knows(Object.fromEntries(list.map((id) => [id, id + 1000])));
  const ids = await lookup(service)(list);
  assert.deepEqual(service.asked.map((part) => part.length), [100, 100, 30]); // prettier-ignore
  assert.equal(ids.size, 230);
  assert.equal(ids.get(230), 1230);
});

test("an answer that is no list counts as a failure", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  browser(t);
  const service = flaky(json({ message: "?" }), json([{ myanimelist: 1, kitsu: 7 }]));
  const ids = lookup(service);
  assert.equal((await ids([1])).size, 0);
  t.mock.timers.tick(LATER);
  assert.equal((await ids([1])).get(1), 7);
});

test("an id is asked for again after a month", async (t) => {
  const month = 30 * 24 * 60 * 60 * 1000;
  browser(t, { "harbor.armcache": { 1: { kitsu: 5, t: Date.now() - month - 1 } } });
  assert.equal((await lookup(knows({ 1: 7 }))([1])).get(1), 7);
});
