import type { MusicTrack } from "./types";
import type { MusicPlaybackOrigin } from "./playback-origin";

export type MusicCheckpointOrigin = NonNullable<MusicPlaybackOrigin>;

export type MusicCheckpoint = {
  key?: string;
  /** Where the queue came from, so the dock title can go back there after a restart. */
  origin?: MusicCheckpointOrigin | null;
  playlistSeeds?: MusicTrack[];
  playlistRecommendations?: { profile: string; tracks: MusicTrack[] };
  sourceKey?: string;
  position?: number;
  /**
   * The playing track itself. A track that played through a substitute source carries an
   * identity that no longer matches anything in the saved queue, so the checkpoint has to
   * be able to restore it on its own instead of falling back to the top of the queue.
   */
  track?: MusicTrack;
  savedAt?: number;
};

const DB_NAME = "harbor-music-session";
const STORE_NAME = "checkpoint";
const DB_VERSION = 1;
const FIRST_ROW = "current";

/**
 * The resume point used to live only in localStorage, which on a real install sits at the
 * 5MB cap: 741 keys, several hundred KB each of disposable addon catalogue cache. setItem
 * then throws QuotaExceededError, the write is inside a catch that swallows it, and the
 * checkpoint silently does not persist. The song resumed from zero and nothing reported a
 * failure. IndexedDB is not on that budget, so the checkpoint stops competing with cache.
 * localStorage is still written as a mirror, because it is synchronous and therefore the
 * only thing that can be trusted during an unload.
 */
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) {
          request.result.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/** `whose` library the song was played from; the first one on this PC has no name. */
export function writeCheckpointToDb(value: MusicCheckpoint | null, whose: string | null): void {
  void openDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      if (value) store.put(value, whose ?? FIRST_ROW);
      else store.delete(whose ?? FIRST_ROW);
    } catch {
      // A failed checkpoint must never interrupt playback.
    }
  });
}

export function readCheckpointFromDb(whose: string | null): Promise<MusicCheckpoint | null> {
  return openDb().then((db) => {
    if (!db) return null;
    return new Promise<MusicCheckpoint | null>((resolve) => {
      try {
        const request = db
          .transaction(STORE_NAME, "readonly")
          .objectStore(STORE_NAME)
          .get(whose ?? FIRST_ROW);
        request.onsuccess = () => resolve((request.result as MusicCheckpoint) ?? null);
        request.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  });
}

const hasAName = (track: MusicTrack | null) =>
  typeof track?.id === "string" && typeof track.title === "string";
const areWhole = (tracks: unknown) => Array.isArray(tracks) && tracks.every(hasAName);

/** The playlist it came from goes too when a part of it is broken: the music library would not open. */
function withoutHalfAList(kept: MusicCheckpoint): MusicCheckpoint {
  const { origin, playlistSeeds: seeds, playlistRecommendations: more } = kept;
  if (
    (origin?.kind !== "catalog" || origin.item) &&
    (!seeds || areWhole(seeds)) &&
    (!more || areWhole(more.tracks))
  )
    return kept;
  const { origin: _, playlistSeeds: __, playlistRecommendations: ___, ...rest } = kept;
  return rest;
}

/**
 * What was kept, without a song that is only half there: the dock shows it from the start, and Harbor
 * would fall over it every time. One without an artist or a length still plays.
 */
export function wholeCheckpoint(kept: MusicCheckpoint | null): MusicCheckpoint | null {
  if (!kept || typeof kept !== "object" || Array.isArray(kept)) return null;
  const whole = withoutHalfAList(kept);
  const { track, ...rest } = whole;
  if (track === undefined) return whole;
  if (!hasAName(track)) return rest;
  const { artist, durationSeconds } = track;
  if (typeof artist === "string" && Number.isFinite(durationSeconds)) return whole;
  return {
    ...rest,
    track: {
      ...track,
      artist: typeof artist === "string" ? artist : "",
      durationSeconds: Number(durationSeconds) || 0,
    },
  };
}

/** The newer of the two stores wins, so a stale mirror cannot undo a good checkpoint. */
export function newerCheckpoint(
  one: MusicCheckpoint | null,
  other: MusicCheckpoint | null,
): MusicCheckpoint | null {
  const a = wholeCheckpoint(one);
  const b = wholeCheckpoint(other);
  if (!a) return b;
  if (!b) return a;
  const at = Number.isFinite(a.savedAt) ? a.savedAt! : 0;
  const bt = Number.isFinite(b.savedAt) ? b.savedAt! : 0;
  return bt > at ? b : a;
}

/**
 * A restored position is only usable when it sits inside the track. The previous guard read
 * `position < duration - 2`, which is false whenever the duration is unknown at boot, so
 * every track whose length the bootstrap did not carry silently resumed from zero.
 */
export function usableCheckpointPosition(
  position: number | undefined,
  durationSeconds: number | undefined,
): number {
  if (!Number.isFinite(position) || (position as number) <= 0) return 0;
  const at = position as number;
  if (!Number.isFinite(durationSeconds) || (durationSeconds as number) <= 0) return at;
  return at < (durationSeconds as number) - 2 ? at : 0;
}
