import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { AutoDlSeries } from "../src/lib/auto-download.ts";
import {
  AFTER_AIR_MS,
  CHECK_INTERVAL_MS,
  NEW_SERIES_MS,
  RETRY_FOR_MS,
  RETRY_MS,
  WATCH_INTERVAL_MS,
  nextCheckAt,
  nextWatchAt,
} from "../src/lib/auto-download/schedule.ts";
import { hookHarness, flushPromises } from "./helpers/hook-harness.ts";

const NOW = Date.parse("2027-01-01T12:00:00Z");
const HOUR = 3_600_000;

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
    nextAirDate: null,
    airedAt: null,
    imdbId: "tt1",
    lastError: null,
    ...patch,
  };
}

test("without a known air date the check stays on the normal interval", () => {
  assert.equal(nextCheckAt([], NOW), NOW + CHECK_INTERVAL_MS);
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
  const waiting = { lastError: "no sources found", airedAt: NOW - 2 * HOUR };
  assert.equal(nextCheckAt([series(waiting)], NOW), NOW + RETRY_MS);
  assert.equal(
    nextCheckAt([series({ ...waiting, lastError: null })], NOW),
    NOW + CHECK_INTERVAL_MS,
  );
  assert.equal(
    nextCheckAt([series({ ...waiting, airedAt: NOW - RETRY_FOR_MS })], NOW),
    NOW + CHECK_INTERVAL_MS,
  );
});

test("an air date that passed while the episode list could not load is tried again", () => {
  const failed = series({ lastError: "couldn't load episodes", nextAirDate: NOW - HOUR });
  assert.equal(nextCheckAt([failed], NOW), NOW + RETRY_MS);
});

test("a series that was never checked goes first, one at its limit never counts", () => {
  assert.equal(nextCheckAt([series({ lastCheckedAt: null })], NOW), NOW + NEW_SERIES_MS);
  const full = series({
    nextAirDate: NOW + HOUR,
    stop: { kind: "count", value: 2, from: 1 },
    grabbedCount: 3,
  });
  assert.equal(nextCheckAt([full], NOW), NOW + CHECK_INTERVAL_MS);
});

test("a closed Harbor is only woken for a series that waits for something", () => {
  const full = series({ stop: { kind: "count", value: 1, from: 0 }, grabbedCount: 1 });
  assert.equal(nextWatchAt([]), null);
  assert.equal(nextWatchAt([full]), null);
  assert.equal(nextWatchAt([full, series()]), NOW + WATCH_INTERVAL_MS);
  const air = NOW + 20 * HOUR;
  assert.equal(nextWatchAt([series({ nextAirDate: air })]), air + AFTER_AIR_MS);
});

function runner(
  t: any,
  list: AutoDlSeries[],
  background = false,
  loadMeta: () => Promise<any> = async () => ({ id: "tt1", videos: [] }),
) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: NOW });
  const nav = { onLine: true };
  const checks: number[] = [];
  const calls: string[] = [];
  const events: Record<string, () => void> = {};
  const target = {
    addEventListener: (name: string, fn: () => void) => (events[name] = fn),
    removeEventListener: (name: string) => delete events[name],
  };
  const harness = hookHarness(
    "src/lib/auto-download/runner.ts",
    "useAutoDownloadRunner",
    {
      "@/lib/auto-download": {
        autoDlList: () => list,
        isAutoDownloaded: () => true,
        recordGrab() {},
        subscribeAutoDownload: () => () => {},
        updateAutoDownload: (id: string, patch: Partial<AutoDlSeries>) => {
          list = list.map((s) => (s.id === id ? { ...s, ...patch } : s));
        },
      },
      "@/lib/cinemeta": {
        narrowMediaType: (type: string) => type,
        meta: () => (checks.push(Date.now()), loadMeta()),
      },
      "@/lib/download/downloads-store": {},
      "@/lib/meta-resource": { resolveMeta: async () => null },
      "@/lib/providers/tmdb/tmdb-imdb-resolve": {},
      "./context": { gatherContext: async () => ({ settings: {} }), readAuthKey: () => null },
      "./episodes": { eligibleEpisodes: () => [], grabKey: () => "", nextUnairedDate: () => null },
      "./resolve": {},
      "./schedule": { limitReached: () => false, nextCheckAt, nextWatchAt },
      "./watch": {
        watchStatus: async () => ({ supported: true, enabled: true, background }),
        publishWatchDue: async (due: number | null) => void calls.push(`due ${due}`),
        downloadsSettled: async () => {},
        closeBackgroundRun: async () => void calls.push("done"),
      },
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
    t.mock.timers.tick(ms);
    await flushPromises();
    t.mock.timers.tick(1000);
    await flushPromises();
  };
  return { harness, checks, calls, events, nav, pass, list: () => list };
}

test("the runner checks soon after start and again when the episode has aired", async (t) => {
  const air = NOW + 2 * HOUR;
  const run = runner(t, [series({ nextAirDate: air })]);
  await run.pass(30_000);
  assert.equal(run.checks.length, 1);
  run.list()[0].nextAirDate = air;
  await run.pass(HOUR);
  assert.equal(run.checks.length, 1);
  await run.pass(HOUR + AFTER_AIR_MS);
  assert.equal(run.checks.length, 2);
  assert.equal(run.list()[0].airedAt, air);
  run.harness.unmount();
});

test("after sleep the runner catches up on the first event, once there is a network", async (t) => {
  const run = runner(t, [series()]);
  await run.pass(30_000);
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
  const run = runner(t, [series({ lastCheckedAt: null })], true);
  await flushPromises();
  await run.pass(1000);
  assert.equal(run.checks.length, 1);
  assert.deepEqual(run.calls.slice(-2), [`due ${NOW + WATCH_INTERVAL_MS}`, "done"]);
  run.harness.unmount();
});

test("a Harbor that was started unseen stays until a check the timer started has ended", async (t) => {
  let answer = (_meta: any) => {};
  const run = runner(t, [series()], true, () => new Promise((resolve) => (answer = resolve)));
  run.nav.onLine = false;
  await flushPromises();
  for (let second = 0; second < 40; second += 2) await run.pass(1000);
  assert.equal(run.checks.length, 0);
  run.nav.onLine = true;
  run.events.online();
  await flushPromises();
  for (let second = 0; second < 6; second += 2) await run.pass(1000);
  assert.equal(run.checks.length, 1);
  assert.equal(run.calls.includes("done"), false);
  answer({ id: "tt1", videos: [] });
  await flushPromises();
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
