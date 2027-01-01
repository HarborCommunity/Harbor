import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import * as autoDownload from "../src/lib/auto-download.ts";
import type { AutoDlSeries } from "../src/lib/auto-download.ts";
import {
  AFTER_AIR_MS,
  CHECK_INTERVAL_MS,
  MIN_GAP_MS,
  RETRY_FOR_DATE_MS,
  RETRY_FOR_MS,
  RETRY_MS,
  WATCH_INTERVAL_MS,
  dueSeries,
  limitReached,
  missingEpisodes,
  nextCheckAt as checkAt,
  nextWatchAt as watchAt,
  seriesCheckAt,
} from "../src/lib/auto-download/schedule.ts";
import { hookHarness, flushPromises } from "./helpers/hook-harness.ts";
import { loadSource } from "./helpers/load-source.ts";

const NOW = Date.parse("2027-01-01T12:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const nextCheckAt = (list: AutoDlSeries[], now: number) => checkAt(list, now, now);
const nextWatchAt = (list: AutoDlSeries[]) => watchAt(list, NOW);

function series(patch: Partial<AutoDlSeries> = {}): AutoDlSeries {
  return {
    id: "tt1",
    title: "Fixture",
    type: "series",
    addedAt: 0,
    allowP2p: false,
    maxHeight: null,
    stop: { kind: "off" },
    lastCheckedAt: NOW,
    lastGrabbed: null,
    grabbedCount: 0,
    grabbedKeys: [],
    started: [],
    nextAirDate: null,
    laterAirDates: [],
    airedAt: null,
    waiting: false,
    imdbId: "tt1",
    lastError: null,
    ...patch,
  };
}

test("without a known air date the check stays on the normal interval", () => {
  assert.equal(nextCheckAt([], NOW), Infinity);
  assert.equal(nextCheckAt([series()], NOW), NOW + CHECK_INTERVAL_MS);
});

test("the soonest episode decides, but never later than the normal interval", () => {
  const list = [
    series({ nextAirDate: NOW + 3 * HOUR }),
    series({ nextAirDate: NOW + HOUR }),
    series({ nextAirDate: NOW + 90 * HOUR }),
  ];
  assert.equal(nextCheckAt(list, NOW), NOW + HOUR + AFTER_AIR_MS);
  assert.equal(nextCheckAt([list[2]], NOW), NOW + CHECK_INTERVAL_MS);
});

test("a check between the air time and its margin does not lose the episode", () => {
  const air = NOW - AFTER_AIR_MS / 2;
  assert.equal(nextCheckAt([series({ nextAirDate: air })], NOW), air + AFTER_AIR_MS);
});

test("a new episode without a source is tried every hour for a day", () => {
  const waiting = { waiting: true, airedAt: NOW - 2 * HOUR };
  assert.equal(nextCheckAt([series(waiting)], NOW), NOW + RETRY_MS);
  assert.equal(nextCheckAt([series({ ...waiting, waiting: false })], NOW), NOW + CHECK_INTERVAL_MS);
  assert.equal(
    nextCheckAt([series({ ...waiting, airedAt: NOW - RETRY_FOR_MS })], NOW),
    NOW + CHECK_INTERVAL_MS,
  );
});

test("an air date that passed while the episode list could not load is tried again", () => {
  const failed = series({ lastError: "couldn't load episodes", nextAirDate: NOW - HOUR });
  assert.equal(nextCheckAt([failed], NOW), NOW + RETRY_MS);
});

test("a known next episode does not stop the hourly retry", () => {
  const weekly = series({ waiting: true, airedAt: NOW - HOUR, nextAirDate: NOW + 7 * DAY });
  assert.equal(nextCheckAt([weekly], NOW), NOW + RETRY_MS);
  assert.equal(
    nextCheckAt([{ ...weekly, nextAirDate: NOW + HOUR / 3 }], NOW),
    NOW + HOUR / 3 + AFTER_AIR_MS,
  );
});

test("a date without a time is retried for longer", () => {
  const midnight = Date.parse("2026-12-31T00:00:00Z");
  const waiting = series({ waiting: true, airedAt: midnight });
  assert.equal(nextCheckAt([waiting], NOW), NOW + RETRY_MS);
  const later = midnight + RETRY_FOR_DATE_MS;
  assert.equal(
    nextCheckAt([{ ...waiting, lastCheckedAt: later }], later),
    later + CHECK_INTERVAL_MS,
  );
});

test("only the series that are due are checked, the longest waiting first", () => {
  const list = [
    series({ id: "idle" }),
    series({ id: "air", nextAirDate: NOW - AFTER_AIR_MS, lastCheckedAt: NOW - HOUR }),
    series({ id: "old", lastCheckedAt: NOW - 7 * HOUR }),
  ];
  assert.deepEqual(
    dueSeries(list, NOW).map((s) => s.id),
    ["old", "air"],
  );
});

test("a series that was never checked goes first, one at its limit never counts", () => {
  assert.equal(nextCheckAt([series({ lastCheckedAt: null })], NOW), NOW + MIN_GAP_MS);
  const full = series({
    nextAirDate: NOW + HOUR,
    stop: { kind: "count", value: 2, from: 1 },
    grabbedCount: 3,
  });
  assert.equal(nextCheckAt([full], NOW), Infinity);
});

test("a closed Harbor is only woken for a series that waits for something", () => {
  const full = series({ stop: { kind: "count", value: 1, from: 0 }, grabbedCount: 1 });
  assert.equal(nextWatchAt([]), null);
  assert.equal(nextWatchAt([full]), null);
  assert.equal(nextWatchAt([full, series()]), NOW + WATCH_INTERVAL_MS);
  const air = NOW + 20 * HOUR;
  assert.equal(nextWatchAt([series({ nextAirDate: air })]), air + AFTER_AIR_MS);
});

type Video = { season: number; episode: number; released: string };
type Show = { videos: Video[]; ready?: Record<number, number>; answer?: Promise<void> };

const video = (episode: number, at: number): Video => ({
  season: 1,
  episode,
  released: new Date(at).toISOString(),
});

function runner(
  t: any,
  list: AutoDlSeries[],
  shows: Record<string, Show> = {},
  {
    phone = false,
    onLine = true,
    background = false,
    stillSending = async () => {},
    real,
  }: {
    phone?: boolean;
    onLine?: boolean;
    background?: boolean;
    stillSending?: () => Promise<void>;
    real?: typeof autoDownload;
  } = {},
) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: NOW });
  const nav = { onLine };
  const checks: Array<{ id: string; at: number }> = [];
  const saved: Array<{ key: string; at: number }> = [];
  const calls: string[] = [];
  const events: Record<string, () => void> = {};
  const target = {
    addEventListener: (name: string, fn: () => void) => (events[name] = fn),
    removeEventListener: (name: string) => delete events[name],
  };
  const downloads: { failing: boolean } = { failing: false };
  const store = { items: [] as any[], changed: () => {} };
  const change = {
    /** The best source first. */
    sources: ["a", "b", "c", "d"],
    oldLink: false,
    latest: "",
    tries: [] as string[],
    wanted: [] as Array<{ first?: string; skip?: string[] }>,
    items: () => store.items.filter((item) => item.id),
    /** Of the download that was started or continued last. */
    setStatus: (status: string, receivedBytes = 0) => {
      store.items = store.items.map((item) =>
        item.id === change.latest ? { ...item, status, receivedBytes } : item,
      );
      store.changed();
    },
  };
  const goesOn = (id: string, how: string) => {
    change.tries.push(`${how} ${id}`);
    change.latest = id;
    store.items = store.items.map((item) =>
      item.id === id ? { ...item, status: "downloading" } : item,
    );
  };
  const episodes = loadSource("src/lib/auto-download/episodes.ts", {
    "@/lib/download/downloads-store": { downloadsSnapshot: () => store.items },
  });
  const patch = (id: string, change: Partial<AutoDlSeries>) => {
    list = list.map((s) => (s.id === id ? { ...s, ...change } : s));
  };
  const harness = hookHarness(
    "src/lib/auto-download/runner.ts",
    "useAutoDownloadRunner",
    {
      "@/lib/auto-download": real ?? {
        autoDlList: () => list,
        resting: () => false,
        nextTry: (s: unknown) => s,
        settleGrabs: () => [],
        isAutoDownloaded: () => true,
        subscribeAutoDownload: () => () => {},
        recordGrab: (id: string, key: string) => {
          saved.push({ key, at: Date.now() });
          const entry = list.find((s) => s.id === id)!;
          patch(id, { grabbedKeys: [...entry.grabbedKeys, key] });
        },
        updateAutoDownload: patch,
      },
      "@/lib/cinemeta": {
        narrowMediaType: (type: string) => type,
        meta: async (_type: string, id: string) => {
          checks.push({ id, at: Date.now() });
          await shows[id]?.answer;
          return { id, videos: shows[id]?.videos ?? [] };
        },
      },
      "@/lib/download/downloads-store": {
        enqueueDownload: async (args: any) => {
          if (downloads.failing) throw new Error("disk full");
          const id = `download-${store.items.length + 1}`;
          const at = { metaId: args.meta.id, season: 1, episode: args.episode.episode };
          store.items = [...store.items, { id, ...at, status: "downloading" }];
          change.tries.push(`new ${args.streamLabel}`);
          change.latest = id;
          return id;
        },
        removeDownload: async (id: string) => {
          change.tries.push(`removed ${id}`);
          store.items = store.items.map((item) => (item.id === id ? { ...item, id: "" } : item));
        },
        continueDownload: async (id: string) => (goesOn(id, "continue"), true),
        downloadCapabilities: () => ({ retry: change.oldLink }),
        retryDownload: async (id: string) => goesOn(id, "retry"),
        downloadsSnapshot: () => store.items.filter((item) => item.id),
        subscribeDownloads: (fn: () => void) => ((store.changed = fn), () => {}),
      },
      "@/lib/keep-awake": {
        keepAwake: (what: string) => (calls.push(`awake ${what}`), () => void calls.push("asleep")),
      },
      "@/lib/platform": { usesAndroidMpv: () => phone, isAndroidTv: () => false },
      "@/lib/meta-resource": { resolveMeta: async () => null },
      "@/lib/providers/tmdb/tmdb-imdb-resolve": {},
      "./context": { gatherContext: async () => ({ settings: {} }), readAuthKey: () => null },
      "./episodes": episodes,
      "./resolve": {
        resolveBestDownload: async (
          meta: { id: string },
          ep: { episode: number },
          { first, skip }: { first?: string; skip?: string[] },
        ) => {
          change.wanted.push({ first, skip });
          if (Date.now() < (shows[meta.id].ready?.[ep.episode] ?? 0)) return null;
          const left = change.sources.filter((source) => !skip?.includes(source));
          const source = left.find((one) => one === first) ?? left[0];
          return source ? { label: source, url: "", source } : null;
        },
      },
      "./schedule": {
        MIN_GAP_MS,
        dueSeries,
        limitReached,
        missingEpisodes,
        nextCheckAt: checkAt,
        nextWatchAt: watchAt,
        seriesCheckAt,
      },
      "./hidden-run": { hiddenRun: () => background },
      "./watch": {
        watchStatus: async () => ({ supported: true, enabled: true, background }),
        reportAlive: async () => {},
        publishWatchDue: async (due: number | null) => void calls.push(`due ${due}`),
        downloadsSettled: async () => {},
        closeBackgroundRun: async () => void calls.push("done"),
      },
      "./closing-work": { closingWorkDone: stillSending },
    },
    {
      navigator: nav,
      document: target,
      window: {
        ...target,
        setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
        clearInterval: (id: any) => clearInterval(id),
      },
    },
  );
  harness.render();
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 30_000) {
      t.mock.timers.tick(Math.min(left, 30_000));
      await flushPromises();
    }
  };
  const remove = (id: string) => {
    list = list.filter((s) => s.id !== id);
  };
  return {
    harness,
    checks,
    saved,
    calls,
    downloads,
    events,
    nav,
    pass,
    change,
    remove,
    list: () => list,
  };
}

const hoursAfter = (air: number, at: number) => Math.floor((at - air) / HOUR);

test("the runner checks soon after start and again when the episode has aired", async (t) => {
  const air = NOW + 2 * HOUR;
  const run = runner(t, [series()], { tt1: { videos: [video(1, air)] } });
  await run.pass(HOUR);
  assert.equal(run.checks.length, 1);
  await run.pass(HOUR + 2 * AFTER_AIR_MS);
  assert.equal(run.checks.length, 2);
  assert.equal(run.list()[0].airedAt, air);
  assert.equal(run.saved.length, 1);
  assert.equal(run.list()[0].waiting, false);
  run.harness.unmount();
});

test("a weekly show is tried every hour until its source appears", async (t) => {
  const air = NOW + HOUR;
  const run = runner(t, [series()], {
    tt1: { videos: [video(1, air), video(2, air + 7 * DAY)], ready: { 1: air + 1.5 * HOUR } },
  });
  await run.pass(8 * HOUR);
  assert.equal(run.saved.length, 1);
  assert.equal(hoursAfter(air, run.saved[0].at), 2);
  run.harness.unmount();
});

test("of two episodes that air together, the one without a source is tried every hour", async (t) => {
  const air = NOW + HOUR;
  const run = runner(t, [series()], {
    tt1: { videos: [video(1, air), video(2, air)], ready: { 2: air + 1.5 * HOUR } },
  });
  await run.pass(8 * HOUR);
  assert.deepEqual(
    run.saved.map((s) => hoursAfter(air, s.at)),
    [0, 2],
  );
  run.harness.unmount();
});

test("an episode whose download could not start is tried again after an hour", async (t) => {
  const air = NOW + HOUR;
  const run = runner(t, [series()], { tt1: { videos: [video(1, air), video(2, air + 7 * DAY)] } });
  run.downloads.failing = true;
  await run.pass(HOUR + 2 * AFTER_AIR_MS);
  assert.equal(run.list()[0].waiting, true);
  run.downloads.failing = false;
  await run.pass(HOUR);
  assert.equal(run.saved.length, 1);
  run.harness.unmount();
});

test("the retry of one series leaves the others alone", async (t) => {
  const air = NOW + HOUR;
  const run = runner(t, [series({ id: "tt1" }), series({ id: "tt2" })], {
    tt1: { videos: [video(1, air)], ready: { 1: air + DAY } },
  });
  await run.pass(5 * HOUR);
  assert.equal(run.checks.filter((c) => c.id === "tt2").length, 1);
  assert.ok(run.checks.filter((c) => c.id === "tt1").length >= 4);
  run.harness.unmount();
});

test("a series that a cut off check did not reach comes right after it", async (t) => {
  const run = runner(
    t,
    [
      series({ id: "tt1", nextAirDate: NOW - 2 * HOUR, lastCheckedAt: NOW - 3 * HOUR }),
      series({ id: "tt2", nextAirDate: NOW - HOUR, lastCheckedAt: NOW - 2 * HOUR }),
    ],
    { tt1: { videos: [], answer: new Promise(() => {}) }, tt2: { videos: [video(1, NOW - HOUR)] } },
  );
  await run.pass(10 * 60_000);
  assert.equal(run.saved.length, 1);
  assert.equal(run.checks.filter((c) => c.id === "tt1").length, 1);
  run.harness.unmount();
});

test("an episode that is out when Harbor starts on a phone is looked for within seconds", async (t) => {
  const air = NOW - HOUR;
  const later = [1, 2, 3, 4, 5].map((week) => air + week * 7 * DAY);
  const run = runner(
    t,
    [
      series({ id: "tt2", lastCheckedAt: NOW - 7 * HOUR }),
      series({ nextAirDate: air, lastCheckedAt: NOW - 7 * DAY }),
    ],
    { tt1: { videos: [video(1, air), ...later.map((at, i) => video(i + 2, at))] } },
    { phone: true },
  );
  await run.pass(4_000);
  assert.deepEqual(
    run.checks.map((c) => c.id),
    ["tt1"],
  );
  assert.equal(run.saved.length, 1);
  assert.equal(run.list()[1].nextAirDate, later[0]);
  assert.deepEqual(run.list()[1].laterAirDates, later.slice(1, 4));
  await run.pass(10 * 60_000);
  assert.deepEqual(
    run.checks.map((c) => c.id),
    ["tt1", "tt2"],
  );
  run.harness.unmount();
});

test("a computer or TV gives its network the usual time first", async (t) => {
  const air = NOW - HOUR;
  const run = runner(t, [series({ nextAirDate: air, lastCheckedAt: NOW - 7 * DAY })], {
    tt1: { videos: [video(1, air)] },
  });
  await run.pass(20_000);
  assert.equal(run.checks.length, 0);
  await run.pass(60_000);
  assert.equal(run.saved.length, 1);
  run.harness.unmount();
});

test("the rest is checked when the missing series is removed before the first check", async (t) => {
  const missing = series({ id: "tt2", nextAirDate: NOW - HOUR, lastCheckedAt: NOW - 7 * DAY });
  const run = runner(t, [series(), missing], {}, { phone: true, onLine: false });
  await run.pass(60_000);
  run.remove("tt2");
  run.nav.onLine = true;
  await run.pass(10 * 60_000);
  assert.deepEqual(
    run.checks.map((c) => c.id),
    ["tt1"],
  );
  run.harness.unmount();
});

test("after sleep the runner catches up on the first event, once there is a network", async (t) => {
  const run = runner(t, [series()]);
  await run.pass(60_000);
  t.mock.timers.setTime(NOW + 20 * HOUR);
  const before = run.checks.length;
  run.nav.onLine = false;
  run.events.visibilitychange();
  await flushPromises();
  assert.equal(run.checks.length, before);
  run.nav.onLine = true;
  run.events.online();
  await flushPromises();
  assert.equal(run.checks.length, before + 1);
  run.harness.unmount();
});

test("a Harbor that was started unseen checks at once, saves the next time and closes", async (t) => {
  const run = runner(t, [series({ lastCheckedAt: null })], {}, { background: true });
  await flushPromises();
  await run.pass(1000);
  await run.pass(1000);
  assert.equal(run.checks.length, 1);
  assert.deepEqual(run.calls.slice(-2), [`due ${NOW + WATCH_INTERVAL_MS}`, "done"]);
  assert.deepEqual(
    run.calls.filter((call) => /awake|asleep/.test(call)),
    ["awake system", "asleep"],
  );
  run.harness.unmount();
});

test("a Harbor that was started unseen stays until a check the timer started has ended", async (t) => {
  let answer = () => {};
  const loading = new Promise<void>((resolve) => (answer = resolve));
  const run = runner(t, [series()], { tt1: { videos: [], answer: loading } }, { background: true });
  run.nav.onLine = false;
  await flushPromises();
  for (let second = 0; second < 40; second++) await run.pass(1000);
  assert.equal(run.checks.length, 0);
  run.nav.onLine = true;
  run.events.online();
  await flushPromises();
  for (let second = 0; second < 6; second++) await run.pass(1000);
  assert.equal(run.checks.length, 1);
  assert.equal(run.calls.includes("done"), false);
  answer();
  await flushPromises();
  await run.pass(1000);
  await run.pass(1000);
  assert.equal(run.calls.at(-1), "done");
  run.harness.unmount();
});

test("a Harbor the user opened never closes itself", async (t) => {
  const run = runner(t, [series()]);
  await run.pass(30_000);
  await run.pass(HOUR);
  assert.equal(run.calls.includes("done"), false);
  run.harness.unmount();
});

test("a hidden Harbor sends its last notification before it closes, but does not wait forever", async (t) => {
  let sent = () => {};
  const run = runner(
    t,
    [series()],
    {},
    { background: true, stillSending: () => new Promise((done) => (sent = done)) },
  );
  for (let i = 0; i < 5; i += 1) await run.pass(1000);
  assert.ok(!run.calls.includes("done"));
  sent();
  for (let i = 0; i < 5; i += 1) await run.pass(1000);
  assert.ok(run.calls.includes("done"));
  run.harness.unmount();
  t.mock.timers.reset();

  const stuck = runner(
    t,
    [series()],
    {},
    { background: true, stillSending: () => new Promise(() => {}) },
  );
  for (let i = 0; i < 40; i += 1) await stuck.pass(1000);
  assert.ok(stuck.calls.includes("done"));
  stuck.harness.unmount();
});

/** The alert time of the episode in `realList`, and the hourly try after it. */
const FIRST_TRY = HOUR + 2 * AFTER_AIR_MS;
const NEXT_TRY = HOUR + AFTER_AIR_MS;

/** The real list of series, with one episode that airs in an hour. */
function realList(t: any) {
  const air = NOW + HOUR;
  for (const entry of autoDownload.autoDlList()) autoDownload.removeAutoDownload(entry.id);
  autoDownload.addAutoDownload({ id: "tt1", type: "series", name: "Fixture" });
  autoDownload.updateAutoDownload("tt1", { addedAt: 0, lastCheckedAt: NOW });
  const shows = { tt1: { videos: [video(1, air), video(2, air + 7 * DAY)] } };
  const run = runner(t, [], shows, { real: autoDownload });
  return { run, entry: () => autoDownload.autoDlList()[0] };
}

test("a download that was cut off goes on where it was, from the same source", async (t) => {
  const { run, entry } = realList(t);
  await run.pass(FIRST_TRY);
  assert.equal(entry().grabbedCount, 1);
  assert.equal(entry().waiting, false);
  run.change.setStatus("interrupted", 900);
  assert.deepEqual([entry().grabbedCount, entry().waiting, entry().lastGrabbed], [0, true, null]);
  await run.pass(NEXT_TRY);
  assert.deepEqual(run.change.wanted.at(-1), { first: "a", skip: undefined });
  assert.deepEqual(run.change.tries, ["new a", "continue download-1"]);
  assert.equal(entry().grabbedCount, 1);
  run.change.setStatus("done");
  assert.deepEqual([entry().grabbedCount, entry().waiting], [1, false]);
  assert.deepEqual(entry().started, []);
  run.harness.unmount();
});

test("the old link is used when the search no longer finds the source", async (t) => {
  const { run } = realList(t);
  await run.pass(FIRST_TRY);
  run.change.setStatus("interrupted", 900);
  run.change.sources = [];
  run.change.oldLink = true;
  await run.pass(NEXT_TRY);
  assert.deepEqual(run.change.tries, ["new a", "retry download-1"]);
  run.harness.unmount();
});

test("the half file stays until another source has brought more", async (t) => {
  const { run } = realList(t);
  await run.pass(FIRST_TRY);
  run.change.setStatus("interrupted", 900);
  run.change.sources = ["b"];
  await run.pass(NEXT_TRY);
  assert.deepEqual(run.change.tries, ["new a", "new b"]);
  run.change.setStatus("downloading", 900);
  assert.equal(run.change.items().length, 2);
  run.change.setStatus("downloading", 901);
  await flushPromises();
  assert.deepEqual(run.change.tries, ["new a", "new b", "removed download-1"]);
  run.harness.unmount();
});

test("when the other source brings nothing, the half file goes on", async (t) => {
  const { run, entry } = realList(t);
  await run.pass(FIRST_TRY);
  run.change.setStatus("interrupted", 900);
  run.change.sources = ["b"];
  await run.pass(NEXT_TRY);
  run.change.setStatus("error", 0);
  await flushPromises();
  assert.deepEqual(run.change.tries, ["new a", "new b", "removed download-2"]);
  assert.deepEqual([entry().grabbedCount, entry().waiting], [0, true]);
  run.change.sources = ["b", "a"];
  await run.pass(NEXT_TRY);
  assert.deepEqual(run.change.wanted.at(-1), { first: "a", skip: ["b"] });
  assert.equal(run.change.tries.at(-1), "continue download-1");
  run.change.setStatus("done", 1000);
  assert.deepEqual([entry().grabbedCount, entry().started.length], [1, 0]);
  run.harness.unmount();
});

test("a dead old link does not count against its source", async (t) => {
  const { run, entry } = realList(t);
  await run.pass(FIRST_TRY);
  run.change.setStatus("interrupted", 900);
  run.change.sources = [];
  run.change.oldLink = true;
  await run.pass(NEXT_TRY);
  run.change.setStatus("error", 900);
  assert.deepEqual([entry().started[0].tries, entry().started[0].bad], [undefined, undefined]);
  run.change.sources = ["b", "a"];
  await run.pass(NEXT_TRY);
  assert.deepEqual(run.change.tries, ["new a", "retry download-1", "continue download-1"]);
  run.harness.unmount();
});

test("with a dead old link another source is taken, and the half file is kept", async (t) => {
  const { run } = realList(t);
  await run.pass(FIRST_TRY);
  run.change.setStatus("interrupted", 900);
  run.change.sources = ["b"];
  run.change.oldLink = true;
  await run.pass(NEXT_TRY);
  run.change.setStatus("error", 900);
  await run.pass(NEXT_TRY);
  assert.deepEqual(run.change.tries, ["new a", "retry download-1", "new b"]);
  run.harness.unmount();
});

test("a source that brings more bytes is kept, one that brings none is left out", async (t) => {
  const { run } = realList(t);
  await run.pass(FIRST_TRY);
  run.change.setStatus("error", 500);
  await run.pass(NEXT_TRY);
  run.change.setStatus("error", 800);
  await run.pass(NEXT_TRY);
  run.change.setStatus("error", 800);
  await run.pass(NEXT_TRY);
  assert.deepEqual(run.change.tries, [
    "new a",
    "continue download-1",
    "continue download-1",
    "new b",
  ]);
  assert.deepEqual(run.change.wanted.at(-1), { first: "a", skip: ["a"] });
  run.harness.unmount();
});

test("after three sources that brought nothing an episode rests for a day and starts again", async (t) => {
  const { run, entry } = realList(t);
  await run.pass(FIRST_TRY);
  for (let i = 0; i < 3; i += 1) {
    run.change.setStatus("error", 0);
    await run.pass(NEXT_TRY);
  }
  const tries = ["new a", "removed download-1", "new b", "removed download-2", "new c"];
  assert.deepEqual(run.change.tries, tries);
  assert.equal(entry().waiting, false);
  await run.pass(DAY - 2 * HOUR);
  assert.deepEqual(run.change.tries, tries);
  assert.equal(entry().lastError, "download failed", "the list of series still says so");
  await run.pass(8 * HOUR);
  assert.deepEqual(run.change.tries, [...tries, "continue download-3"]);
  assert.deepEqual(run.change.wanted.at(-1), { first: "c", skip: [] });
  run.harness.unmount();
});

test("a canceled download is not tried again, one that was retried by hand counts", async (t) => {
  const { run, entry } = realList(t);
  await run.pass(HOUR + 2 * AFTER_AIR_MS);
  run.change.setStatus("canceled");
  await run.pass(2 * HOUR);
  assert.equal(entry().grabbedCount, 1);
  assert.equal(run.change.items().length, 1);
  run.harness.unmount();
  t.mock.timers.reset();

  const again = realList(t);
  await again.run.pass(HOUR + 2 * AFTER_AIR_MS);
  again.run.change.setStatus("error");
  again.run.change.setStatus("downloading");
  await again.run.pass(2 * HOUR);
  assert.equal(again.run.change.items().length, 1);
  again.run.change.setStatus("done");
  assert.equal(again.entry().grabbedCount, 1);
  again.run.harness.unmount();
});
