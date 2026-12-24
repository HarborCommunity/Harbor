import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule, quietImports } from "./helpers/module-dom.ts";
import { LATER, cacheParts, flaky } from "./helpers/flaky-service.ts";

const NOW = Date.UTC(2026, 9, 10);
const day = "2026-10-12";
const title = (id: string, type: string) => ({ id, type, name: id, mtime: 0, temp: false });
const setUp = (t: any, parts: Record<string, unknown>) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { resolveSavedCalendar } = evaluateModule(
    "src/lib/calendar-library.ts",
    quietImports({
      "./calendar-time": { localDateTimeFromIso: (iso?: string) => ({ date: iso ?? "" }) },
      "./recent-failures": cacheParts["@/lib/recent-failures"],
      ...parts,
    }),
  );
  return async (id: string, type: string) => {
    let unanswered = 0;
    const onUnanswered = () => (unanswered += 1);
    const items = await resolveSavedCalendar([title(id, type)], 2026, 9, {
      tmdbKey: "key",
      onUnanswered,
    });
    return [items.length, unanswered];
  };
};

test("a series that no service answered for comes back a minute later", async (t) => {
  const videos = [{ season: 1, episode: 1, released: day }];
  const cinemeta = flaky(null, { name: "Show", videos });
  const look = setUp(t, {
    "./cinemeta": { meta: cinemeta.fetch },
    "./providers/tmdb/tmdb-calendar": { tmdbFindByImdb: async () => ({ tvId: null }) },
  });
  assert.deepEqual(await look("tt1", "series"), [0, 1]);
  assert.deepEqual(await look("tt1", "series"), [0, 1]);
  assert.equal(cinemeta.asked.length, 1, "not again within the minute");
  t.mock.timers.tick(LATER);
  assert.deepEqual(await look("tt1", "series"), [1, 0]);
});

test("a film TMDB did not answer for comes back a minute later", async (t) => {
  const tmdb = flaky(null, { name: "Film", releaseDate: day });
  const look = setUp(t, { "./providers/tmdb/tmdb-calendar": { tmdbMovieRelease: tmdb.fetch } });
  assert.deepEqual(await look("tmdb:movie:5", "movie"), [0, 1]);
  assert.deepEqual(await look("tmdb:movie:5", "movie"), [0, 1]);
  assert.equal(tmdb.asked.length, 1, "not again within the minute");
  t.mock.timers.tick(LATER);
  assert.deepEqual(await look("tmdb:movie:5", "movie"), [1, 0]);
});

test("a film that is long out is not asked for every minute", async (t) => {
  const tmdb = flaky({ name: "Film", releaseDate: "1999-01-01" });
  const look = setUp(t, { "./providers/tmdb/tmdb-calendar": { tmdbMovieRelease: tmdb.fetch } });
  assert.deepEqual(await look("tmdb:movie:5", "movie"), [0, 0]);
  t.mock.timers.tick(LATER);
  assert.deepEqual(await look("tmdb:movie:5", "movie"), [0, 0]);
  assert.equal(tmdb.asked.length, 1);
});
