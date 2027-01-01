import { useSyncExternalStore } from "react";
import type { Meta } from "@/lib/cinemeta";
import { durableSetItem } from "@/lib/durable-store";

export type AutoDlStop =
  | { kind: "off" }
  | { kind: "seasonEnd" }
  | { kind: "count"; value: number; from?: number };

/** What the next try of an episode has to know about the ones before. */
export type AutoDlHistory = {
  /** Where the file comes from, see `sourceKey`. */
  source?: string;
  /** How far the download got. */
  bytes?: number;
  /** Tries that brought nothing. */
  tries?: number;
  /** The sources of those tries. */
  bad?: string[];
  /** It runs with the link from back then. When that is dead, it says nothing about the source. */
  oldLink?: boolean;
  /** What an earlier source brought, kept until this one has brought more. */
  half?: AutoDlHalf;
};

export type AutoDlHalf = { downloadId: string; source?: string; bytes: number; oldLink?: boolean };

/** A download that was started for a series and has not ended well yet. */
export type AutoDlStarted = AutoDlHistory & {
  downloadId: string;
  key: string;
  label: string;
  failed?: boolean;
  failedAt?: number;
};

const MAX_TRIES = 3;
const REST_MS = 24 * 60 * 60 * 1000;

const triedOut = (s: AutoDlStarted) => !!s.failed && (s.tries ?? 0) >= MAX_TRIES;

/** After a few tries that brought nothing an episode rests for a day. */
export const resting = (s: AutoDlStarted, now: number) =>
  triedOut(s) && now < (s.failedAt ?? 0) + REST_MS;

/** What the next try starts from. After the rest every source gets another chance. */
export const nextTry = (s: AutoDlStarted): AutoDlStarted =>
  triedOut(s) ? { ...s, tries: 0, bad: [] } : s;

export type AutoDlSeries = {
  id: string;
  title: string;
  poster?: string;
  type: string;
  addedAt: number;
  allowP2p: boolean;
  maxHeight: number | null;
  stop: AutoDlStop;
  lastCheckedAt: number | null;
  lastGrabbed: string | null;
  grabbedCount: number;
  grabbedKeys: string[];
  started: AutoDlStarted[];
  nextAirDate: number | null;
  /** The dates after the next one, so a phone can go on telling while Harbor stays closed. */
  laterAirDates: number[];
  /** The last air date a check has passed. */
  airedAt: number | null;
  /** An episode that has aired is not saved yet. */
  waiting: boolean;
  imdbId: string | null;
  lastError: string | null;
};

const KEY = "harbor.auto-download.v1";

let items: AutoDlSeries[] = load();
const listeners = new Set<() => void>();

function normalize(e: Partial<AutoDlSeries> & { id: string }): AutoDlSeries {
  const stop: AutoDlStop =
    e.stop && typeof e.stop === "object" && typeof (e.stop as AutoDlStop).kind === "string"
      ? (e.stop as AutoDlStop)
      : { kind: "off" };
  return {
    id: e.id,
    title: typeof e.title === "string" ? e.title : "",
    poster: typeof e.poster === "string" ? e.poster : undefined,
    type: typeof e.type === "string" ? e.type : "series",
    addedAt: typeof e.addedAt === "number" ? e.addedAt : Date.now(),
    allowP2p: e.allowP2p === true,
    maxHeight: typeof e.maxHeight === "number" ? e.maxHeight : null,
    stop,
    lastCheckedAt: typeof e.lastCheckedAt === "number" ? e.lastCheckedAt : null,
    lastGrabbed: typeof e.lastGrabbed === "string" ? e.lastGrabbed : null,
    grabbedCount: typeof e.grabbedCount === "number" ? e.grabbedCount : 0,
    grabbedKeys: Array.isArray(e.grabbedKeys)
      ? e.grabbedKeys.filter((k) => typeof k === "string")
      : [],
    started: Array.isArray(e.started)
      ? e.started.filter((s) => s && typeof s.downloadId === "string" && typeof s.key === "string")
      : [],
    nextAirDate: typeof e.nextAirDate === "number" ? e.nextAirDate : null,
    laterAirDates: Array.isArray(e.laterAirDates)
      ? e.laterAirDates.filter((d) => typeof d === "number")
      : [],
    airedAt: typeof e.airedAt === "number" ? e.airedAt : null,
    waiting: e.waiting === true,
    imdbId: typeof e.imdbId === "string" ? e.imdbId : null,
    lastError: typeof e.lastError === "string" ? e.lastError : null,
  };
}

function load(): AutoDlSeries[] {
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    return arr.filter((e) => e && typeof e.id === "string").map(normalize);
  } catch {
    return [];
  }
}

function persist(next: AutoDlSeries[]): void {
  // The enabled state is a persisted rule, not an optimistic transfer status.
  durableSetItem(KEY, JSON.stringify(next));
  items = next;
  listeners.forEach((l) => l());
}

export function autoDlList(): AutoDlSeries[] {
  return items;
}

export function isAutoDownloaded(id: string): boolean {
  return items.some((i) => i.id === id);
}

export function addAutoDownload(meta: Meta): AutoDlSeries {
  const existing = items.find((i) => i.id === meta.id);
  if (existing) return existing;
  const entry: AutoDlSeries = {
    id: meta.id,
    title: meta.name,
    poster: meta.poster,
    type: meta.type,
    addedAt: Date.now(),
    allowP2p: false,
    maxHeight: null,
    stop: { kind: "off" },
    lastCheckedAt: null,
    lastGrabbed: null,
    grabbedCount: 0,
    grabbedKeys: [],
    started: [],
    nextAirDate: null,
    laterAirDates: [],
    airedAt: null,
    waiting: false,
    imdbId: meta.id.startsWith("tt") ? meta.id : null,
    lastError: null,
  };
  persist([entry, ...items]);
  return entry;
}

export function recordGrab(
  id: string,
  key: string,
  grabbedLabel: string,
  downloadId: string,
  history: AutoDlHistory = {},
): void {
  const next = items.map((i) => {
    if (i.id !== id || i.grabbedKeys.includes(key)) return i;
    return {
      ...i,
      grabbedKeys: [...i.grabbedKeys, key],
      grabbedCount: i.grabbedCount + 1,
      lastGrabbed: grabbedLabel,
      started: [
        ...i.started.filter((s) => s.key !== key),
        { ...history, downloadId, key, label: grabbedLabel },
      ],
    };
  });
  persist(next);
}

function afterFailure(s: AutoDlStarted, broke: boolean, received: number): AutoDlStarted {
  const failed = { ...s, failed: true, failedAt: Date.now() };
  // Harbor was closed, or some more of the file came: the same source goes on next time.
  if (!broke || received > (s.bytes ?? 0))
    return { ...failed, bytes: Math.max(s.bytes ?? 0, received), oldLink: false };
  if (s.oldLink) return failed;
  const tries = (s.tries ?? 0) + 1;
  const bad = s.source ? [...(s.bad ?? []), s.source] : s.bad;
  if (!s.half) return { ...failed, tries, bad };
  // Back to the half file that is already there.
  const { key, label, failedAt } = failed;
  return { ...s.half, key, label, failed: true, failedAt, tries, bad };
}

/**
 * An episode counts from the moment its download starts, and no longer when that download breaks
 * off, so the next check tries it again. Canceling or deleting a download is a decision and stays.
 * Returns the downloads that are no longer needed, because another source has brought more.
 */
export function settleGrabs(
  downloads: Array<{ id: string; status: string; receivedBytes?: number }>,
): string[] {
  if (!items.some((i) => i.started.length > 0)) return [];
  const over: string[] = [];
  const byId = new Map(downloads.map((d) => [d.id, d]));
  const next = items.map((i) => {
    let entry = i;
    for (let s of i.started) {
      const download = byId.get(s.downloadId);
      const now = download?.status;
      const failed = now === "error" || now === "interrupted";
      const others = entry.started.filter((o) => o !== s);
      if (s.half && (now === "done" || (download?.receivedBytes ?? 0) > s.half.bytes)) {
        over.push(s.half.downloadId);
        s = { ...s, half: undefined };
        entry = { ...entry, started: [...others, s] };
      }
      if (now === "downloading" || now === "paused" || (failed && s.failed)) continue;
      if (failed) {
        const after = afterFailure(s, now === "error", download?.receivedBytes ?? 0);
        if (after.downloadId !== s.downloadId) over.push(s.downloadId);
        entry = {
          ...entry,
          started: [...others, after],
          grabbedKeys: entry.grabbedKeys.filter((k) => k !== s.key),
          grabbedCount: Math.max(0, entry.grabbedCount - 1),
          lastGrabbed: entry.lastGrabbed === s.label ? null : entry.lastGrabbed,
          waiting: entry.waiting || !resting(after, Date.now()),
          lastError: "download failed",
        };
      } else if (now && s.failed) {
        // Somebody pressed Retry in the list of downloads.
        entry = {
          ...entry,
          started: others,
          grabbedKeys: [...entry.grabbedKeys, s.key],
          grabbedCount: entry.grabbedCount + 1,
          lastGrabbed: s.label,
        };
      } else entry = { ...entry, started: others };
    }
    return entry;
  });
  if (next.some((entry, at) => entry !== items[at])) persist(next);
  return over;
}

export function removeAutoDownload(id: string): void {
  persist(items.filter((i) => i.id !== id));
}

export function updateAutoDownload(id: string, patch: Partial<AutoDlSeries>): void {
  persist(items.map((i) => (i.id === id ? { ...i, ...patch } : i)));
}

export function toggleAutoDownload(meta: Meta): boolean {
  if (isAutoDownloaded(meta.id)) {
    removeAutoDownload(meta.id);
    return false;
  }
  addAutoDownload(meta);
  return true;
}

export function subscribeAutoDownload(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useAutoDownload(): AutoDlSeries[] {
  return useSyncExternalStore(
    subscribeAutoDownload,
    () => items,
    () => items,
  );
}

export function useIsAutoDownloaded(id: string): boolean {
  return useSyncExternalStore(
    subscribeAutoDownload,
    () => isAutoDownloaded(id),
    () => isAutoDownloaded(id),
  );
}
