import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule, quietImports } from "./helpers/module-dom.ts";
import { FAILURES, LATER, browser, flaky, json } from "./helpers/flaky-service.ts";

const film = (i: number) => ({ id: `tt${i}`, name: `Film ${i}`, poster: "p" });
const films = Array.from({ length: 24 }, (_, i) => film(i));

for (const [how, failure] of FAILURES)
  test(`Harbor's list of award winners is asked for again after ${how}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
    browser(t);
    const harbor = flaky(failure, json(films));
    const { fetchAwardWinners } = evaluateModule(
      "src/lib/feed/award-winners.ts",
      quietImports({
        "@/lib/config/endpoints": { HARBOR_API_BASE: "" },
        "@/lib/safe-fetch": { safeFetch: harbor.fetch },
      }),
    );
    const count = async () => (await fetchAwardWinners("")).length;
    assert.equal(await count(), 0);
    assert.equal(await count(), 0);
    assert.equal(harbor.asked.length, 1, "not again within the minute");
    t.mock.timers.tick(LATER);
    assert.equal(await count(), 24);
  });

test("award winners TMDB did not answer for are looked up again", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  browser(t);
  let up = false;
  let asked = 0;
  const entries = films.map((f) => ({ workTitle: f.name, year: 2000 }));
  const { fetchAwardWinners } = evaluateModule(
    "src/lib/feed/award-winners.ts",
    quietImports({
      "@/lib/awards-history": {
        bundledAwardsVersion: () => 1,
        readAwardHistory: () => [{ entries }],
      },
      "@/lib/config/endpoints": { HARBOR_API_BASE: "" },
      "@/lib/safe-fetch": { safeFetch: async () => json(null) },
      "@/lib/providers/tmdb": {
        tmdbSearchMovie: async (_key: string, name: string) => {
          asked += 1;
          return up ? films.find((f) => f.name === name) : null;
        },
      },
    }),
  );
  const count = async () => (await fetchAwardWinners("key")).length;
  assert.equal(await count(), 0);
  up = true;
  assert.equal(await count(), 0);
  assert.equal(asked, 24, "not again within the minute");
  t.mock.timers.tick(LATER);
  assert.equal(await count(), 24);
});

test("a feed that came empty is filled a minute later, not tomorrow", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const trending = flaky([], [], [], [film(1)]);
  const nothing = async () => [];
  const { getPool } = evaluateModule("src/lib/feed/pool.ts", {
    "@/lib/cinemeta": {},
    "@/lib/providers/tmdb": {
      tmdbTrending: trending.fetch,
      tmdbDiscover: nothing,
      tmdbMovieRow: nothing,
      tmdbSeriesRow: nothing,
    },
    "./tags": {
      DECADES: [],
      LANGUAGES: [],
      MOVIE_GENRES: {},
      dailySeed: () => 1,
      pickRandom: () => [],
      shuffle: (list: unknown[]) => list,
    },
  });
  const count = async () => (await getPool("key")).length;
  assert.equal(await count(), 0);
  assert.equal(await count(), 0);
  assert.equal(trending.asked.length, 3, "not again within the minute");
  t.mock.timers.tick(LATER);
  assert.equal(await count(), 1);
});
