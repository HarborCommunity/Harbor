import { useEffect, useSyncExternalStore } from "react";
import {
  autoDlList,
  isAutoDownloaded,
  nextTry,
  recordGrab,
  resting,
  settleGrabs,
  subscribeAutoDownload,
  updateAutoDownload,
  type AutoDlHalf,
  type AutoDlSeries,
  type AutoDlStarted,
} from "@/lib/auto-download";
import { meta as fetchMeta, narrowMediaType, type Meta } from "@/lib/cinemeta";
import {
  continueDownload,
  downloadCapabilities,
  downloadsSnapshot,
  enqueueDownload,
  removeDownload,
  retryDownload,
  subscribeDownloads,
} from "@/lib/download/downloads-store";
import { keepAwake } from "@/lib/keep-awake";
import { resolveMeta } from "@/lib/meta-resource";
import { isAndroidTv, usesAndroidMpv } from "@/lib/platform";
import { tmdbImdbId } from "@/lib/providers/tmdb/tmdb-imdb-resolve";
import { closingWorkDone } from "./closing-work";
import { gatherContext, readAuthKey, type AutoDlContext } from "./context";
import { eligibleEpisodes, grabKey, unairedDates } from "./episodes";
import { hiddenRun } from "./hidden-run";
import { resolveBestDownload, type DownloadPick } from "./resolve";
import {
  MIN_GAP_MS,
  dueSeries,
  limitReached,
  missingEpisodes,
  nextCheckAt,
  nextWatchAt,
  seriesCheckAt,
} from "./schedule";
import {
  closeBackgroundRun,
  downloadsSettled,
  publishWatchDue,
  reportAlive,
  watchStatus,
} from "./watch";

const FIRST_DELAY_MS = 30_000;
/** On a phone, where the alert for an episode that is out may just have opened Harbor. */
const QUICK_DELAY_MS = 3_000;
const TICK_MS = 30_000;
const NETWORK_WAIT_MS = 60_000;
const CLOSING_WORK_MS = 20_000;
const RUN_BUDGET_MS = 8 * 60 * 1000;
const ENQUEUE_TIMEOUT_MS = 60_000;
const BETWEEN_SERIES_MS = 500;
const MAX_CONCURRENT = 2;

let running = false;
let runGen = 0;
let nextRunAt: number | null = null;
let lastRunAt: number | null = null;
const checkingIds = new Set<string>();
const claimedKeys = new Set<string>();
const stateListeners = new Set<() => void>();

function notifyState(): void {
  stateListeners.forEach((l) => l());
}

function subscribeState(fn: () => void): () => void {
  stateListeners.add(fn);
  return () => stateListeners.delete(fn);
}

/** When this series is checked next, which can be later than the next check of another one. */
export function useNextCheckAt(series: AutoDlSeries, now: number): number | null {
  const read = () => {
    if (nextRunAt == null || lastRunAt == null) return nextRunAt;
    return Math.max(lastRunAt + MIN_GAP_MS, seriesCheckAt(series, now));
  };
  return useSyncExternalStore(subscribeState, read, read);
}

export function useIsChecking(id: string): boolean {
  return useSyncExternalStore(
    subscribeState,
    () => checkingIds.has(id),
    () => checkingIds.has(id),
  );
}

export function useIsRunning(): boolean {
  return useSyncExternalStore(
    subscribeState,
    () => running,
    () => running,
  );
}

function settleDownloads(): void {
  try {
    for (const id of settleGrabs(downloadsSnapshot())) void clearTry(id);
  } catch {
    // The list could not be saved. The next change of a download tries again.
  }
}

/** What is left of an earlier try would keep the file name, and one more row for each try. */
async function clearTry(downloadId: string): Promise<void> {
  await removeDownload(downloadId).catch(() => {});
}

/** Makes room for another source, but keeps the bigger half file until that one has brought more. */
async function setAside(failed: AutoDlStarted): Promise<AutoDlHalf | undefined> {
  const { downloadId, source, oldLink } = failed;
  const bytes = downloadsSnapshot().find((d) => d.id === downloadId)?.receivedBytes ?? 0;
  const older = failed.half;
  if (bytes <= (older?.bytes ?? 0)) {
    await clearTry(downloadId);
    return older;
  }
  if (older) await clearTry(older.downloadId);
  return { downloadId, source, bytes, oldLink };
}

/** Goes on where a download broke off: with a new link to the same file, or else the old link. */
async function goOn(
  failed: AutoDlStarted,
  hit: DownloadPick | null,
): Promise<"newLink" | "oldLink" | null> {
  if (!failed.source || failed.bad?.includes(failed.source)) return null;
  try {
    if (hit?.source === failed.source) {
      const goes = await continueDownload(failed.downloadId, hit.url, hit.headers);
      return goes ? "newLink" : null;
    }
    // The old link is already known to be dead, and there is another source.
    if (hit && failed.oldLink) return null;
    if (!downloadCapabilities(failed.downloadId)?.retry) return null;
    await retryDownload(failed.downloadId);
    return "oldLink";
  } catch {
    return null;
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    p.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function createLimiter(max: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    active--;
    queue.shift()?.();
  };
  return function run<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        active++;
        fn().then(resolve, reject).finally(next);
      };
      if (active < max) start();
      else queue.push(start);
    });
  };
}

type SeriesResolution = { meta: Meta | null; imdbId: string | null };

async function seriesImdbId(series: AutoDlSeries, ctx: AutoDlContext): Promise<string | null> {
  if (series.id.startsWith("tt")) return series.id;
  if (series.imdbId) return series.imdbId;
  if (!ctx.settings.tmdbKey) return null;
  const resolved = await tmdbImdbId(ctx.settings.tmdbKey, series.id).catch(() => null);
  if (resolved) updateAutoDownload(series.id, { imdbId: resolved });
  return resolved;
}

async function seriesMeta(series: AutoDlSeries, ctx: AutoDlContext): Promise<SeriesResolution> {
  if (narrowMediaType(series.type) !== "series") return { meta: null, imdbId: null };
  const imdbId = await seriesImdbId(series, ctx);
  const lookupId = imdbId ?? series.id;
  const direct = await fetchMeta("series", lookupId).catch(() => null);
  if (direct) return { meta: direct, imdbId };
  const viaAddon = await resolveMeta(readAuthKey(), "series", lookupId).catch(() => null);
  return { meta: viaAddon, imdbId };
}

async function processSeries(
  series: AutoDlSeries,
  ctx: AutoDlContext,
  grabbed: Set<string>,
  limit: ReturnType<typeof createLimiter>,
  signal: AbortSignal,
  gen: number,
): Promise<void> {
  // Before the first request, so a series that hangs does not come first again in the next check.
  updateAutoDownload(series.id, { lastCheckedAt: Date.now() });
  const { meta: m, imdbId } = await seriesMeta(series, ctx);
  if (gen !== runGen) return;
  const now = Date.now();
  const justAired = m && series.nextAirDate != null && series.nextAirDate <= now;
  const [nextAirDate = null, ...laterAirDates] = m ? unairedDates(m) : [];
  updateAutoDownload(series.id, {
    lastCheckedAt: now,
    ...(m ? { nextAirDate, laterAirDates } : {}),
    airedAt: justAired ? series.nextAirDate : series.airedAt,
    lastError: !m
      ? "couldn't load episodes"
      : series.started.some((s) => resting(s, now))
        ? "download failed"
        : null,
  });
  if (!m || signal.aborted) return;

  if (series.stop.kind === "count" && series.stop.from == null) {
    updateAutoDownload(series.id, { stop: { ...series.stop, from: series.grabbedCount } });
  }
  for (const k of series.grabbedKeys) grabbed.add(k);
  for (const s of series.started) if (resting(s, now)) grabbed.add(s.key);

  const fresh = autoDlList().find((s) => s.id === series.id) ?? series;
  const eps = eligibleEpisodes(fresh, m, grabbed);
  // Set before the search: a check that is cut off here leaves the episode waiting.
  updateAutoDownload(series.id, { waiting: eps.length > 0 });
  if (eps.length === 0) return;

  const attempted: string[] = [];
  let found = 0;
  await Promise.all(
    eps.map((ep) =>
      limit(async () => {
        if (signal.aborted || gen !== runGen) return;
        const current = autoDlList().find((s) => s.id === series.id);
        if (!current || limitReached(current)) return;
        const key = grabKey(series.id, ep.season, ep.episode);
        if (grabbed.has(key) || claimedKeys.has(key)) return;
        attempted.push(key);
        const broken = current.started.find((s) => s.key === key && s.failed);
        const failed = broken && nextTry(broken);
        const hit = await resolveBestDownload(m, ep, {
          first: failed?.source,
          skip: failed?.bad,
          allowP2p: current.allowP2p,
          maxHeight: current.maxHeight,
          imdbId,
          debrids: ctx.debrids,
          addons: ctx.addons,
          signal,
        });
        if (signal.aborted || gen !== runGen) return;
        if (grabbed.has(key) || claimedKeys.has(key)) return;
        grabbed.add(key);
        claimedKeys.add(key);
        try {
          const link = failed && (await goOn(failed, hit));
          if (failed && link) {
            found += 1;
            const { downloadId, label, source, bytes, tries, bad, half } = failed;
            const oldLink = link === "oldLink";
            const history = { source, bytes, tries, bad, half, oldLink };
            recordGrab(series.id, key, label, downloadId, history);
            settleDownloads();
            return;
          }
          if (!hit) {
            grabbed.delete(key);
            return;
          }
          found += 1;
          const half = failed && (await setAside(failed));
          const downloadId = await withTimeout(
            enqueueDownload({
              meta: m,
              episode: ep,
              streamLabel: hit.label,
              url: hit.url,
              headers: hit.headers ?? null,
              auto: true,
            }),
            ENQUEUE_TIMEOUT_MS,
          );
          recordGrab(series.id, key, `S${ep.season}E${ep.episode}`, downloadId, {
            source: hit.source,
            tries: failed?.tries,
            bad: failed?.bad,
            half,
          });
          settleDownloads();
        } catch {
          grabbed.delete(key);
        } finally {
          claimedKeys.delete(key);
        }
      }),
    ),
  );
  if (signal.aborted || gen !== runGen) return;
  const kept = autoDlList().find((s) => s.id === series.id)?.grabbedKeys ?? [];
  updateAutoDownload(series.id, {
    waiting: attempted.some((key) => !kept.includes(key)),
    ...(attempted.length > 0 && found === 0 ? { lastError: "no sources found" } : {}),
  });
}

async function runSeriesList(
  list: AutoDlSeries[],
  signal: AbortSignal,
  gen: number,
): Promise<void> {
  const ctx = await gatherContext();
  if (signal.aborted || gen !== runGen) return;
  const grabbed = new Set<string>();
  const limit = createLimiter(MAX_CONCURRENT);
  for (const series of list) {
    if (signal.aborted || gen !== runGen) break;
    if (!isAutoDownloaded(series.id)) continue;
    if (gen === runGen) {
      checkingIds.add(series.id);
      notifyState();
    }
    try {
      await processSeries(series, ctx, grabbed, limit, signal, gen);
    } finally {
      if (gen === runGen) {
        checkingIds.delete(series.id);
        notifyState();
      }
    }
    await delay(BETWEEN_SERIES_MS);
  }
}

export async function runAutoDownloadCheck(list = autoDlList()): Promise<boolean> {
  if (running) return false;
  if (list.length === 0) return false;
  running = true;
  lastRunAt = Date.now();
  const gen = ++runGen;
  const controller = new AbortController();
  let budget: ReturnType<typeof setTimeout> | undefined;
  try {
    notifyState();
    const deadline = new Promise<void>((resolve) => {
      budget = setTimeout(() => {
        controller.abort();
        resolve();
      }, RUN_BUDGET_MS);
    });
    await Promise.race([runSeriesList(list, controller.signal, gen), deadline]);
  } catch {
    // Whatever was not reached stays due.
  } finally {
    if (budget) clearTimeout(budget);
    running = false;
    if (checkingIds.size > 0) checkingIds.clear();
    notifyState();
  }
  return true;
}

function checkEnded(): Promise<void> {
  return new Promise((resolve) => {
    let stop = () => {};
    const look = () => {
      if (running) return;
      stop();
      resolve();
    };
    stop = subscribeState(look);
    look();
  });
}

/** Harbor was started unseen, only for this: check at once, finish the downloads and close. */
async function runInBackground(): Promise<void> {
  if (!(await watchStatus()).background) return;
  void reportAlive();
  const giveUpAt = Date.now() + NETWORK_WAIT_MS;
  while (navigator.onLine === false && Date.now() < giveUpAt) await delay(1000);
  // Nobody moves the mouse, and a computer that falls asleep cuts the download off.
  const release = keepAwake("system");
  await runAutoDownloadCheck();
  // The timer may have started a check of its own: first here, or during a long download.
  do {
    await checkEnded();
    await downloadsSettled();
    await Promise.race([closingWorkDone(), delay(CLOSING_WORK_MS)]);
  } while (running);
  release();
  settleDownloads();
  await publishWatchDue(nextWatchAt(autoDlList(), Date.now()));
  await closeBackgroundRun();
}

/**
 * Compares the clock instead of trusting one long timer: a timer stands still while the computer
 * sleeps or Android has frozen the app, and the check must run as soon as Harbor is back.
 */
export function useAutoDownloadRunner(): void {
  useEffect(() => {
    const phone = usesAndroidMpv() && !isAndroidTv();
    const quick = phone && missingEpisodes(autoDlList(), Date.now()).length > 0;
    const firstAt = Date.now() + (quick ? QUICK_DELAY_MS : FIRST_DELAY_MS);
    const tick = () => {
      if (hiddenRun()) void reportAlive();
      const now = Date.now();
      const due = lastRunAt == null ? firstAt : nextCheckAt(autoDlList(), lastRunAt, now);
      if (due !== nextRunAt) {
        nextRunAt = due;
        notifyState();
      }
      void publishWatchDue(nextWatchAt(autoDlList(), Date.now()));
      // Offline, every series would fail and wait for its next turn.
      if (now < due || navigator.onLine === false) return;
      // The quick check takes only what is out, the rest follows when Harbor has settled.
      if (lastRunAt != null) void runAutoDownloadCheck(dueSeries(autoDlList(), now));
      else {
        // The series it was for may be gone by now, and an empty check would never be followed by another.
        const missing = quick ? missingEpisodes(autoDlList(), now) : [];
        void runAutoDownloadCheck(missing.length > 0 ? missing : undefined);
      }
    };
    // Downloads that were cut off when Harbor closed.
    settleDownloads();
    const stopSettling = subscribeDownloads(settleDownloads);
    tick();
    void runInBackground();
    const first = setTimeout(tick, QUICK_DELAY_MS);
    const timer = window.setInterval(tick, TICK_MS);
    const unsubscribe = subscribeAutoDownload(tick);
    window.addEventListener("online", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(first);
      window.clearInterval(timer);
      unsubscribe();
      stopSettling();
      window.removeEventListener("online", tick);
      document.removeEventListener("visibilitychange", tick);
      nextRunAt = null;
      notifyState();
    };
  }, []);
}
