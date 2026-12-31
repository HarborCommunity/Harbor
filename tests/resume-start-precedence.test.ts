import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import * as movies from "../src/lib/player/movie-resume.ts";
import * as profiles from "../src/lib/cw-profile.ts";
import * as store from "../src/lib/resume.ts";
import { takeStremioPlace, takeStremioPlaces } from "../src/lib/stremio-places.ts";
import type { LibraryItem } from "../src/lib/stremio.ts";
import { hookHarness } from "./helpers/hook-harness.ts";

const args = {
  metaId: "tt100",
  authKey: "fixture",
  season: 1,
  episode: 1,
  imdbId: null,
  imdbVerified: false,
  openingVid: "tt100:1:1",
};
const movie = { season: undefined, episode: undefined, openingVid: args.metaId };
const movieState = {
  season: undefined,
  episode: undefined,
  video_id: args.metaId,
  duration: 634_000,
};
const viewer = (privateProfile: string | null) => ({
  privateCwProfileId: () => privateProfile,
  cwProfileScope: () => ({ profileId: "p", sharedId: "p", private: privateProfile != null }),
});

function harness(local: any, patch: any = {}, privateProfile: string | null = null) {
  const writes: any[] = [];
  let reads = 0;
  const { state, delayMs, ...rest } = patch;
  const remote = {
    _id: "tt100",
    _mtime: new Date(10000).toISOString(),
    ...rest,
    state: {
      video_id: "tt100:1:1",
      season: 1,
      episode: 1,
      timeOffset: 600000,
      duration: 1800000,
      flaggedWatched: 1,
      ...state,
    },
  };
  const h = hookHarness("src/lib/player/resume-start.ts", "resolveStartMs", {
    "@/lib/player/movie-resume": movies,
    "@/lib/resume": {
      readResumeEntry: () => local,
      saveResumeBatch: (batch: any) => writes.push(...batch),
    },
    "@/lib/cw-profile": viewer(privateProfile),
    "@/lib/stremio": {
      libraryGetOne: async () => {
        reads++;
        if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
        return remote;
      },
      episodeFromVideoId: () => ({ season: 1, episode: 1 }),
    },
  });
  return {
    run: (overrides = {}) => h.render({ ...args, ...overrides }),
    writes,
    get reads() {
      return reads;
    },
  };
}

test("a stale watched flag cannot erase a fresh mid-episode local resume", async () => {
  const h = harness({ ms: 300000, t: 20000 });
  assert.deepEqual(await h.run(), { ms: 300000, finished: false, fromRemote: false });
  assert.equal(h.writes.length, 0);
});
test("a Trakt episode pause at 87% still resumes without a matching Stremio position", async () => {
  const local = { ms: 1_566_000, t: 20000, pct: 0.87, source: "trakt" };
  const expected = { ms: local.ms, fromRemote: false, finished: false };
  const offline = harness(local);
  assert.deepEqual(await offline.run({ authKey: null }), expected);
  assert.equal(offline.reads, 0);
  const other = harness(local, { state: { episode: 2, video_id: "tt100:1:2" } });
  assert.deepEqual(await other.run(), expected);
});
test("newer remote mid-episode progress can resume despite its historical watched flag", async () => {
  const h = harness({ ms: 300000, t: 5000 });
  assert.deepEqual(await h.run(), { ms: 600000, finished: false, fromRemote: true });
});
test("newer completion restarts while older completion cannot override a rewatch", async () => {
  for (const localTime of [5000, 20000]) {
    const h = harness({ ms: 300000, t: localTime }, { state: { timeOffset: 1750000 } });
    assert.equal((await h.run()).finished, localTime < 10000);
  }
});
test("80% watched is still unwatched, so it resumes; finished (85%+) restarts", async () => {
  for (const [offset, finished] of [
    [1440000, false],
    [1620000, true],
  ] as const) {
    const h = harness({ ms: 300000, t: 5000 }, { state: { timeOffset: offset } });
    assert.equal((await h.run()).finished, finished, `${offset / 18000}%`);
  }
});
test("a movie synced at 10:34 of 10:34 restarts even if the same position is cached locally", async () => {
  for (const local of [null, { ms: 634_000, t: 10000 }]) {
    const h = harness(local, { state: { ...movieState, timeOffset: 634_000 } });
    assert.deepEqual(await h.run(movie), { ms: 634_000, finished: true, fromRemote: !local });
  }
});
test("a slower account rewatch wins before a finished movie restarts, without delaying ordinary resumes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const remote = { delayMs: 700, state: { ...movieState, timeOffset: 380_400 } };
  for (const entry of [
    { ms: 0, pct: 1 },
    { ms: 634_000, durationMs: 634_000 },
    { ms: 550_000, durationMs: 634_000, creditsMs: 540_000 },
  ]) {
    const h = harness({ ...entry, t: 5000 }, remote);
    const start = h.run(movie);
    t.mock.timers.tick(700);
    assert.deepEqual(await start, { ms: 380_400, finished: false, fromRemote: true });
    assert.equal(h.writes[0].ms, 380_400);
  }
  const paused = harness({ ms: 120_000, durationMs: 634_000, t: 5000 }, remote);
  const start = paused.run(movie);
  t.mock.timers.tick(500);
  assert.deepEqual(await start, { ms: 120_000, finished: false, fromRemote: false });
  t.mock.timers.tick(200);
  assert.equal(paused.writes.length, 0);
});
test("a finished movie still restarts when the next lookup times out or has no progress", async (t) => {
  const first = harness(null, { state: { ...movieState, timeOffset: 634_000 } });
  await first.run(movie);
  const saved = first.writes[0];
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const slow = harness(saved, {
    _mtime: new Date(20000).toISOString(),
    state: { ...movieState, timeOffset: 120_000 },
  }).run(movie);
  t.mock.timers.tick(3000);
  assert.deepEqual(await slow, { ms: 634_000, finished: true, fromRemote: false });
  const empty = harness(saved, { state: { ...movieState, timeOffset: 0 } });
  assert.equal((await empty.run(movie)).finished, true);
});
test("a newer partial movie rewatch wins over a completed sync", async () => {
  const h = harness({ ms: 120_000, t: 20000 }, { state: { ...movieState, timeOffset: 634_000 } });
  assert.deepEqual(await h.run(movie), { ms: 120_000, finished: false, fromRemote: false });
  assert.equal(h.writes.length, 0);
});
test("a synced pause keeps its timestamp if an older copy has a different runtime", async () => {
  const first = harness(null, { state: { ...movieState, timeOffset: 120_000 } });
  await first.run(movie);
  const older = harness(first.writes[0], {
    _mtime: new Date(5000).toISOString(),
    state: { ...movieState, duration: 600_000, timeOffset: 600_000 },
  });
  assert.deepEqual(await older.run(movie), { ms: 120_000, finished: false, fromRemote: false });
});
test("a movie's watched flag alone cannot restart a rewatch with unknown duration", async () => {
  const h = harness(null, { state: { ...movieState, timeOffset: 120_000, duration: 0 } });
  assert.deepEqual(await h.run(movie), { ms: 120_000, finished: false, fromRemote: true });
});
test("movies restart at the configured watched threshold", async () => {
  for (const [timeOffset, finished] of [
    [570_599, false],
    [570_600, true],
  ] as const) {
    const h = harness(null, { state: { ...movieState, timeOffset } });
    assert.equal((await h.run({ ...movie, finishRatio: 0.9 })).finished, finished);
  }
});
test("a library metadata edit cannot outrank the actual watch timestamp", async () => {
  const h = harness(
    { ms: 300000, t: 20000 },
    { _mtime: new Date(40000).toISOString(), state: { lastWatched: new Date(5000).toISOString() } },
  );
  assert.equal((await h.run()).ms, 300000);
});
test("imported percentage uses the real runtime when local progress wins", async () => {
  const h = harness({ ms: 9999999, pct: 0.4, t: 20000 });
  assert.deepEqual(await h.run(), { ms: 720000, finished: false, fromRemote: false });
});
test("remote progress from a different episode cannot replace local progress", async () => {
  const h = harness({ ms: 300000, t: 5000 }, { state: { episode: 2, video_id: "tt100:1:2" } });
  assert.deepEqual(await h.run(), { ms: 300000, finished: false, fromRemote: false });
});
test("private profiles never use another profile's cloud resume", async () => {
  const h = harness({ ms: 300000, t: 5000 }, {}, "private");
  assert.equal((await h.run()).ms, 300000);
  assert.equal(h.reads, 0);
});

test("slow cloud lookup stays shared across TTL expiry and remains fresh after completion", async () => {
  let at = 0;
  let reads = 0;
  let finish!: (value: any) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const h = hookHarness(
    "src/lib/player/resume-start.ts",
    "resolveStartMs",
    {
      "@/lib/player/movie-resume": movies,
      "@/lib/resume": { readResumeEntry: () => null, saveResumeBatch() {} },
      "@/lib/cw-profile": viewer(null),
      "@/lib/stremio": {
        libraryGetOne: () => {
          reads++;
          return pending;
        },
        episodeFromVideoId: () => ({ season: 1, episode: 1 }),
      },
    },
    {
      Date: class extends Date {
        static now() {
          return at;
        }
      },
    },
  );
  const first = h.render(args);
  at = 31_000;
  const second = h.render(args);
  assert.equal(reads, 1);
  finish({ state: { season: 1, episode: 1, timeOffset: 600000, duration: 1800000 } });
  assert.equal((await first).ms, 600000);
  assert.equal((await second).ms, 600000);
  at = 40_000;
  assert.equal((await h.render(args)).ms, 600000);
  assert.equal(reads, 1);
  at = 62_000;
  await h.render(args);
  assert.equal(reads, 2);
});

test("local progress bounds the cloud wait without late writes changing playback", async () => {
  let expire!: () => void;
  let finish!: (value: any) => void;
  let writes = 0;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const h = hookHarness(
    "src/lib/player/resume-start.ts",
    "resolveStartMs",
    {
      "@/lib/player/movie-resume": movies,
      "@/lib/resume": {
        readResumeEntry: () => ({ ms: 300000, t: 1000 }),
        saveResumeBatch: () => {
          writes++;
        },
      },
      "@/lib/cw-profile": viewer(null),
      "@/lib/stremio": { libraryGetOne: () => pending, episodeFromVideoId: () => null },
    },
    {
      setTimeout: (callback: () => void, ms: number) => {
        assert.equal(ms, 500);
        expire = callback;
        return 1;
      },
      clearTimeout() {},
    },
  );
  const result = h.render(args);
  expire();
  assert.deepEqual(await result, { ms: 300000, fromRemote: false, finished: false });
  finish({ state: { timeOffset: 600000, season: 1, episode: 1 } });
  await Promise.resolve();
  assert.equal(writes, 0);
});

test("a 10:34 import survives a slow account before and after an equal-time lookup", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const item = {
    _id: args.metaId,
    type: "movie",
    _mtime: new Date(10000).toISOString(),
    state: { ...movieState, timeOffset: 634_000, lastWatched: new Date(9000).toISOString() },
  } as LibraryItem;
  const start = (slow: boolean) => {
    const h = hookHarness("src/lib/player/resume-start.ts", "resolveStartMs", {
      "@/lib/player/movie-resume": movies,
      "@/lib/resume": store,
      "@/lib/cw-profile": profiles,
      "@/lib/stremio": { libraryGetOne: async () => item },
    });
    const result = h.render({ ...args, ...movie });
    if (slow) t.mock.timers.tick(3000);
    return result;
  };
  for (const open of [
    () => takeStremioPlaces([item]),
    () => takeStremioPlace(args.metaId, item, false),
    () => start(false),
  ]) {
    for (const originalTime of [null, 9000, 10000]) {
      store.clearResume(args.metaId);
      if (originalTime) store.saveResumeBatch([{ id: args.metaId, ms: 634_000, t: originalTime }]);
      await open();
      const saved = store.readResumeEntry(args.metaId)!;
      assert.equal(saved.t, originalTime ?? 9000);
      assert.equal(saved.durationMs, 634_000);
      for (const slow of [true, false, true]) assert.equal((await start(slow)).finished, true);
    }
  }
});

test("the movie button and player agree on the same place with no account", async () => {
  const meta = { id: args.metaId, type: "movie", runtime: "2h 0min" };
  const settings = { resumePlayback: true };
  for (const [entry, expected] of [
    [{ ms: 5_000 }, "play"],
    [{ ms: 5_001 }, "resume"],
    [{ ms: 6_264_000, source: "trakt", pct: 0.87 }, "resume"],
    [{ ms: 6_480_000 }, "replay"],
    [{ ms: 6_600_000, durationMs: 7_200_000, creditsMs: 6_900_000 }, "resume"],
    [{ ms: 634_000, durationMs: 634_000 }, "replay"],
  ] as const) {
    const local = { ...entry, t: 10000 };
    const start = await harness(local).run({
      ...movie,
      authKey: null,
      movieRuntimeMs: movies.movieRuntimeMs(meta.runtime),
    });
    assert.equal(movies.movieResumeAction(local, settings, meta), expected);
    assert.equal(!start.finished && start.ms > 5000, expected === "resume");
    assert.equal(start.finished, expected === "replay");
  }
});

test("movie runtime fills missing duration, with a short way back except at the end", async () => {
  for (const [timeOffset, recoverSec] of [
    [570_600, 570.6],
    [634_000, undefined],
  ] as const) {
    const h = harness(null, { state: { ...movieState, timeOffset, duration: 0 } });
    const result = await h.run({ ...movie, movieRuntimeMs: movies.movieRuntimeMs("10:34") });
    assert.equal(result.finished, true);
    assert.equal(result.recoverSec, recoverSec);
  }
});

test("a completed zero offset beats an older pause but not a newer rewatch", async () => {
  for (const t of [5000, 20000]) {
    const h = harness({ ms: 120_000, t }, { state: { ...movieState, timeOffset: 0 } });
    const result = await h.run(movie);
    assert.equal(result.finished, t < 10000);
    assert.equal(result.ms, t < 10000 ? 0 : 120_000);
    assert.equal(h.writes.length, t < 10000 ? 1 : 0);
  }
});

test("a completed movie's optional jump survives closing, syncing and reopening offline", async () => {
  const h = harness(null, { state: { ...movieState, timeOffset: 0, timeWatched: 590_000 } });
  assert.deepEqual(await h.run(movie), {
    ms: 0,
    finished: true,
    fromRemote: true,
    recoverSec: 590,
  });
  const next = harness(h.writes[0]);
  assert.deepEqual(await next.run({ ...movie, authKey: null }), {
    ms: 0,
    finished: true,
    fromRemote: false,
    recoverSec: 590,
  });
  assert.equal(next.reads, 0);
});

test("a newer pause under the title's other verified id beats an older finished film", async () => {
  const writes: unknown[] = [];
  const h = hookHarness("src/lib/player/resume-start.ts", "resolveStartMs", {
    "@/lib/player/movie-resume": movies,
    "@/lib/resume": {
      readResumeEntry: () => null,
      saveResumeBatch: (batch: unknown[]) => writes.push(...batch),
    },
    "@/lib/cw-profile": viewer(null),
    "@/lib/stremio": {
      libraryGetOne: async (_: string, id: string) => ({
        _mtime: new Date(id === args.metaId ? 10000 : 20000).toISOString(),
        state: { ...movieState, timeOffset: id === args.metaId ? 634_000 : 120_000 },
      }),
    },
  });
  const result = await h.render({
    ...args,
    ...movie,
    metaId: "tmdb:movie:1",
    imdbId: args.metaId,
    imdbVerified: true,
  });
  assert.deepEqual(result, { ms: 120_000, finished: false, fromRemote: true });
  assert.equal(writes.length, 1);
});

test("an older account duration can identify the cut without taking over a newer local pause", async () => {
  const minute = 60_000;
  for (const [position, finished] of [
    [170, false],
    [200, false],
    [210, true],
  ] as const) {
    const local = { ms: position * minute, t: 20_000 };
    const h = harness(local, {
      state: { ...movieState, timeOffset: 10 * minute, duration: 228 * minute },
    });
    const start = await h.run({ ...movie, movieRuntimeMs: 179 * minute });
    assert.equal(start.ms, local.ms);
    assert.equal(start.fromRemote, false);
    assert.equal(start.finished, finished, String(position));
    assert.equal(h.writes.length, 0);
  }
});

test("a pause beyond the advertised runtime belongs to a longer cut", async () => {
  const local = { ms: 200 * 60_000, t: 20_000 };
  const meta = { id: args.metaId, type: "movie", runtime: "179 min" };
  const start = await harness(local).run({
    ...movie,
    authKey: null,
    movieRuntimeMs: movies.movieRuntimeMs(meta.runtime),
  });
  assert.deepEqual(start, { ms: local.ms, fromRemote: false, finished: false });
  assert.equal(movies.movieResumeAction(local, { resumePlayback: true }, meta), "resume");
});

test("a later sync of the same cut retains the known credits until a different cut wins", () => {
  const timing = movies.movieTiming(
    { meta: { id: args.metaId, type: "movie", name: "Film" } },
    { durationSec: 634.0009, chapters: [{ title: "End credits", startSec: 610 }] },
  );
  assert.equal(timing?.durationMs, 634_000);
  const local = { ms: 550_000, t: 5000, ...timing };
  const item = {
    _mtime: new Date(10000).toISOString(),
    state: { timeOffset: 590_000, duration: 634_000 },
  } as LibraryItem;
  const same = movies.movieResumeFromLibrary(item, local)!;
  assert.equal(movies.movieFinished(same, 0), false);
  assert.equal(movies.movieFinished(same, 0, 0.9), true);
  const other = movies.movieResumeFromLibrary(
    { ...item, state: { timeOffset: 590_000, duration: 620_000 } },
    local,
  )!;
  assert.equal(movies.movieFinished(other, 0), true);
});
