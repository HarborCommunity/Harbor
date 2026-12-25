import {
  libraryGetOneStrict,
  libraryPut,
  resolvedEpisodeCoords,
  type LibraryItem,
} from "@/lib/stremio";
import { isNuvioProviderActive } from "./active-profile-id";
import { withItemLock } from "./stremio-item-lock";
import { recordAfter, type Play } from "./stremio-play-record";
import { setItemOrThrow } from "./storage-recovery";

const KEY = "harbor.stremio.write-queue.v1";

/** What waits of one title: a change of its record, and then what was played. */
type Pending = {
  authKey: string;
  item?: LibraryItem;
  /** Only the resume point is to go: the rest of `item` is an old copy. */
  positionOnly?: boolean;
  /** The episode ticks the account had before this change. Missing in entries of older versions. */
  ticksBefore?: string | null;
  plays?: Play[];
};

type PutOptions = {
  acknowledged?: boolean;
  /** For a change of the episode ticks: what the account had. Left out, the ticks are only a copy. */
  ticksBefore?: string | null;
};

const queue = new Map<string, Pending>();
const activeWrites = new Map<string, symbol>();
let loaded = false;
let started = false;

function queueKey(authKey: string, id: string): string {
  return JSON.stringify([authKey, id]);
}

function idOf({ item, plays }: Pending): string | undefined {
  return item?._id ?? plays?.[0]?.id;
}

/** Whether its record is one that the account had, with a change. */
function isWhole(pending: Pending | undefined): boolean {
  return !!pending?.item && !pending.positionOnly;
}

function mtimeMs(item: Pick<LibraryItem, "_mtime"> | null | undefined): number {
  const m = item?._mtime as unknown;
  if (typeof m === "number" && Number.isFinite(m)) return m;
  const parsed = Date.parse(String(m ?? ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (Array.isArray(raw)) {
      for (const p of raw) {
        const id = p && idOf(p);
        if (typeof id === "string" && typeof p.authKey === "string") {
          queue.set(queueKey(p.authKey, id), p);
        }
      }
    }
  } catch {}
}

function persist(acknowledged = false): void {
  try {
    setItemOrThrow(KEY, JSON.stringify([...queue.values()]));
  } catch (error) {
    if (acknowledged) throw error;
  }
}

function ticksOf(item: LibraryItem | null | undefined): string | null {
  return item?.state?.watched || null;
}

function enqueue(key: string, change: Pending, acknowledged = false): void {
  const existing = queue.get(key);
  // It carries on a tick that already waits, so it also keeps what that tick started from.
  if (isWhole(change) && change.ticksBefore === undefined) {
    change.ticksBefore = isWhole(existing) ? existing!.ticksBefore : ticksOf(change.item);
  }
  queue.set(key, change);
  try {
    persist(acknowledged);
  } catch (error) {
    if (existing) queue.set(key, existing);
    else queue.delete(key);
    throw error;
  }
}

function withoutPosition(item: LibraryItem, at: string): LibraryItem {
  return { ...item, state: { duration: 0, ...item.state, timeOffset: 0 }, _mtime: at };
}

/** Whether `item` stands at a later episode than `card`. */
function isAhead(item: LibraryItem, card: LibraryItem): boolean {
  const there = resolvedEpisodeCoords(item);
  const here = resolvedEpisodeCoords(card);
  if (!there || !here) return false;
  return (there.season - here.season || there.episode - here.episode) > 0;
}

/** The ticks after a waiting change: another device may have ticked episodes in the meantime. */
function ticksAfter(pending: Pending, remote: LibraryItem | null): string | null {
  const here = ticksOf(pending.item);
  const there = ticksOf(remote);
  if (!there || pending.ticksBefore === undefined) return here;
  return there === pending.ticksBefore ? here : there;
}

/** The title as the account has it now with a waiting change, null for nothing. */
function changed(pending: Pending, remote: LibraryItem | null): LibraryItem | null {
  const { item, positionOnly } = pending;
  if (!item) return null;
  if (positionOnly) {
    if (!remote?.state || isAhead(remote, item)) return null;
    return withoutPosition(remote, item._mtime);
  }
  // Queued playback progress must preserve the current explicit bookmark state.
  const removed = remote ? remote.removed === true : true;
  const temp = removed || (remote ? remote.temp === true : true);
  const state = { ...item.state, watched: ticksAfter(pending, remote) } as LibraryItem["state"];
  return { ...item, state, removed, temp };
}

/**
 * What all that waits makes of the title as the account has it now, null for nothing. What came into
 * the account later stays, but for the last play while it `isPlaying`, whatever the clocks say.
 */
function applied(
  pending: Pending,
  remote: LibraryItem | null,
  isPlaying = false,
): LibraryItem | null {
  const { item, plays = [] } = pending;
  const seconds = (at: string | undefined) => Math.floor(mtimeMs({ _mtime: at ?? "" }) / 1000);
  const isLater = (at: string) => seconds(at) > seconds(remote?._mtime);
  let record = item && isLater(item._mtime) ? changed(pending, remote) : null;
  for (const play of plays) {
    if (!isLater(play.at) && !(isPlaying && play === plays.at(-1))) continue;
    record = recordAfter(play, record ?? remote) ?? record;
  }
  return record;
}

export type CloudLibraryPutResult = { ok: boolean; sealed: boolean };

/**
 * Detailed result for callers that must distinguish an intentional Nuvio seal
 * from a successful Stremio write or a queued failure.
 */
export async function cloudLibraryPutDetailed(
  authKey: string,
  item: LibraryItem,
  options: PutOptions = {},
): Promise<CloudLibraryPutResult> {
  if (isNuvioProviderActive()) return { ok: true, sealed: true };
  load();
  const key = queueKey(authKey, item._id);
  const queuedAtStart = queue.get(key);
  const write = Symbol();
  activeWrites.set(key, write);
  try {
    await libraryPut(authKey, item);
    const queued = queue.get(key);
    if (
      queued?.item &&
      queued === queuedAtStart &&
      activeWrites.get(key) === write &&
      mtimeMs(queued.item) <= mtimeMs(item)
    ) {
      // What was played meanwhile is not in it.
      if (queued.plays) queue.set(key, { authKey, plays: queued.plays });
      else queue.delete(key);
      persist();
    }
    return { ok: true, sealed: false };
  } catch {
    if (activeWrites.get(key) !== write) {
      if (options.acknowledged)
        throw new Error("A newer library change replaced this pending write.");
      return { ok: false, sealed: false };
    }
    const existing = queue.get(key);
    if (mtimeMs(item) >= mtimeMs(existing?.item)) {
      const change = { authKey, item, ticksBefore: options.ticksBefore, plays: existing?.plays };
      enqueue(key, change, options.acknowledged);
    }
    return { ok: false, sealed: false };
  } finally {
    if (activeWrites.get(key) === write) activeWrites.delete(key);
  }
}

export async function cloudLibraryPut(
  authKey: string,
  item: LibraryItem,
  options: PutOptions = {},
): Promise<boolean> {
  return (await cloudLibraryPutDetailed(authKey, item, options)).ok;
}

/**
 * Notes what was played, to be sent with `flushTitle`: Harbor can be closed before the account has
 * answered. What it makes of the record is only worked out then, so nothing is undone that came
 * into the account meanwhile.
 */
export function notePlay(authKey: string, play: Play): void {
  if (isNuvioProviderActive()) return;
  load();
  const key = queueKey(authKey, play.id);
  const waiting = queue.get(key);
  const before = waiting?.plays ?? [];
  const last = before.at(-1);
  // What begins once more after its end was watched all the same.
  const goesOn = last?.videoId === play.videoId && (play.isOver || !last.isOver);
  const plays = [...(goesOn ? before.slice(0, -1) : before), play];
  enqueue(key, { ...waiting, authKey, plays });
}

/**
 * Takes the resume point of a removed card out of the account. The card itself is never written: a
 * page can show an old copy, and the episodes that were ticked since then would go with it.
 */
export async function cloudClearPosition(
  authKey: string,
  card: LibraryItem,
  at: string,
  options: { acknowledged?: boolean } = {},
): Promise<boolean> {
  if (isNuvioProviderActive()) return true;
  return withItemLock(card._id, async () => {
    load();
    const key = queueKey(authKey, card._id);
    const change = { authKey, item: withoutPosition(card, at), positionOnly: true };
    let remote: LibraryItem | null = null;
    let answered = true;
    try {
      remote = await libraryGetOneStrict(authKey, card._id);
    } catch {
      answered = false;
    }
    const waiting = queue.get(key);
    if (!answered && !isWhole(waiting)) {
      enqueue(key, change, options.acknowledged);
      return false;
    }
    // Progress that still waits to be sent is newer than what the account has.
    const progress = waiting && applied(waiting, remote);
    const cleared = changed(change, progress ?? remote);
    if (!cleared) return answered;
    if (!answered) {
      enqueue(key, { authKey, item: cleared }, options.acknowledged);
      return false;
    }
    // The place of what was played must not come back.
    if (waiting?.item) queue.set(key, { ...waiting, plays: undefined });
    else queue.delete(key);
    const sent = await cloudLibraryPut(authKey, cleared, options);
    persist();
    return sent;
  });
}

export async function flushWriteQueue(): Promise<void> {
  // Nuvio mode seals Stremio writes, but the queue must survive so unsynced
  // changes replay when the Stremio provider is active again.
  if (isNuvioProviderActive()) return;
  load();
  if (queue.size === 0) return;
  // Snapshot this pass: writes queued during an awaited request belong to the next pass.
  // eslint-disable-next-line unicorn/no-useless-spread
  for (const [key, pending] of [...queue.entries()]) {
    await withItemLock(idOf(pending)!, () => send(key, pending)).catch(() => {});
  }
  persist();
}

/** Sends what waits of one title, for whoever has its lock. False when something still does. */
export async function flushTitle(authKey: string, id: string, isPlaying = false): Promise<boolean> {
  load();
  const key = queueKey(authKey, id);
  const pending = queue.get(key);
  if (!pending) return true;
  await send(key, pending, isPlaying).catch(() => {});
  persist();
  return !queue.has(key);
}

async function send(key: string, pending: Pending, isPlaying = false): Promise<void> {
  const remote = await libraryGetOneStrict(pending.authKey, idOf(pending)!);
  // Nothing is written to Stremio while Nuvio is in use, so it waits on.
  if (queue.get(key) !== pending || isNuvioProviderActive()) return;
  const item = applied(pending, remote, isPlaying);
  if (item) await libraryPut(pending.authKey, item);
  if (queue.get(key) === pending) queue.delete(key);
}

export function startWriteQueueFlusher(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  load();
  window.addEventListener("online", () => {
    if (!isNuvioProviderActive()) void flushWriteQueue();
  });
  window.setInterval(() => {
    if (!isNuvioProviderActive()) void flushWriteQueue();
  }, 60000);
  window.addEventListener("harbor:account-provider-changed", (e) => {
    const detail = (e as CustomEvent)?.detail;
    if (detail?.provider === "stremio" || !isNuvioProviderActive()) {
      void flushWriteQueue();
    }
  });
  if (!isNuvioProviderActive() && queue.size > 0) void flushWriteQueue();
}
