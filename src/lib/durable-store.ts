import { invoke } from "@tauri-apps/api/core";

// localStorage keys (and their `<key>.<profile>` or `<key>:<profile>` variants) also kept in user-data.json.
export const DURABLE_PREFIXES = [
  "harbor.watchevents.v1",
  // Playback history, the watchlist (not its Stremio aggregate cache) and the manual watched-mark stores.
  "harbor.playback-history.v1",
  "harbor.watchlist.v1",
  "harbor.manualwatched.v1",
  "harbor.manualunwatched.v1",
  "harbor.manualwatched.meta.v1",
  "harbor.manualwatched.dismissed.v1",
  "harbor.manualunwatched.at.v1",
  "harbor.manualwatched.at.v1",
  "harbor.manualwatched.fromremote.v1",
  // Custom and manga lists, collections (harbor.collections.<profile> for separate profiles) and favorites.
  "harbor.customlists.v1",
  "harbor.mangalists.v1",
  "harbor.collections",
  "harbor.favorites.v1",
  "harbor.mangafav.v1",
  "harbor.charfavorites.v1",
  // Local Continue Watching, the local files removed from the library and episodes hidden from a show.
  "harbor.localcw.v1",
  "harbor.localcw.private.v1",
  "harbor.library.local.removed.v1",
  "harbor.hiddenepisodes.v1",
  // Your ratings (harbor.ratings.v1, harbor.ratings.<profile> for separate profiles) and their import receipts.
  "harbor.ratings",
  // Manga reading position per title and the chapters marked read, one key per profile.
  "harbor.mangaread.v1",
  "harbor.mangaread.chapters.v1",
  // Bookmarks and annotations made in the manga and eBook readers (not eBook line positions or resume points).
  "harbor.mangabookmarks.v1",
  "harbor.ebook.bookmarks.v1",
  "harbor.ebook.annotations.v1",
  // Saved games, keyed harbor.games.saved.v1:<profile>.
  "harbor.games.saved.v1",
  // Games library choices per profile: collections, Steam imports, pins and covers, custom games and notes.
  "harbor.games.collections.v1",
  "harbor.games.steam-imports.v1",
  "harbor.games.presentation.v1",
  "harbor.games.custom.v1",
  "harbor.games.notes.v1",
  // Installed addons (manifests slimmed), the disabled set and the display order.
  "harbor.installed-addons",
  "harbor.addons.disabled",
  "harbor.addonOrder",
  // Live TV favorites, pinned channels and per-playlist group and country choices.
  "harbor.iptv.favorites.v2",
  "harbor.iptv.pins.v1",
  "harbor.iptv.groupPrefs.v1",
  "harbor.iptv.countryPrefs.v1",
  // Sports reminders and streams attached to leagues or games.
  "harbor.sports.reminders.v1",
  "harbor.sports.sources.v1",
  // Discovery queue saves and blocks (not the snoozes).
  "harbor.feed.saved",
  "harbor.feed.blocked",
  // Layout and presets: pinned catalogs, detail sections, subtitle presets, hover styles, music EQ.
  "harbor.pinnedcatalogs.v1",
  "harbor.detailLayout",
  "harbor.sub.presets.v1",
  "harbor.custom-hover.v1",
  "harbor.music.listening-profiles.v1",
  // Home-server connections (tokens stay in secrets.json), auto-download series and kids' quiz stars.
  "harbor.media-server.connections.v1",
  "harbor.auto-download.v1",
  "harbor.kids.learn.v1",
];

// Exact keys, not prefixes: the profile roster the per-profile keys belong to and the onboarding flags (not harbor.onboarding.bp).
const DURABLE_KEYS = ["harbor.profiles.v1", "harbor.onboarding"];

// Set once this WebView profile has been reconciled with user-data.json; without it the file's keys are restored.
const MARKER_KEY = "harbor.durable-store.v1";
// Reserved metadata inside user-data.json (never localStorage, never durable): the durable keys a
// failed restore still owes, so the file wins only for them. A full localStorage cannot record
// this list, which is why it lives in the file.
const PENDING_RESTORE_KEY = "__harbor.pendingRestore.v1";
// Fallback copy of that list for when the metadata write itself fails; not durable.
const LOCAL_PENDING_KEY = "harbor.durable-store.pending.v1";
// The roster and onboarding flags are tiny, and losing the roster is what lets a replacement
// profile win, so they are restored before anything larger can spend the store's room.
const RESTORE_PRIORITY = ["harbor.profiles.v1", "harbor.onboarding"];
const WRITE_DELAY_MS = 300;
// Some durable keys change on every autosave tick, so scheduled writes are spaced out; pagehide still flushes at once.
const MIN_WRITE_INTERVAL_MS = 10_000;

let available = false;
let loaded = false;
// Set when boot could not restore every key from user-data.json. The file keeps the last complete
// copy for the rest of this session: nothing is merged back from it, new durable changes stay in
// localStorage only, and the next boot that restores fully flushes them. The marker stays unset.
let restoreIncomplete = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let writeChain: Promise<void> = Promise.resolve();
let lastWriteAt = -Infinity;
let lastContent: string | null = null;

export function isDurableKey(key: string): boolean {
  return (
    DURABLE_KEYS.includes(key) ||
    DURABLE_PREFIXES.some((p) => key === p || key.startsWith(`${p}.`) || key.startsWith(`${p}:`))
  );
}

function snapshot(): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key || !isDurableKey(key)) continue;
    const value = localStorage.getItem(key);
    if (value != null) out[key] = value;
  }
  return out;
}

async function writeSnapshot(): Promise<void> {
  if (!available || restoreIncomplete) return;
  const content = JSON.stringify(snapshot());
  if (content === lastContent) return;
  lastWriteAt = Date.now();
  try {
    await invoke("user_data_write", { content });
    lastContent = content;
  } catch (error) {
    console.error("[durable-store] user_data_write failed", error);
  }
}

/** Writes the durable keys to user-data.json now; writes run one at a time. */
export function flushDurableStore(): Promise<void> {
  if (timer != null) clearTimeout(timer);
  timer = null;
  if (restoreIncomplete) return writeChain;
  writeChain = writeChain.then(writeSnapshot);
  return writeChain;
}

/** Schedules a write after durable keys changed in localStorage, including direct removals. */
export function syncDurableStore(): void {
  if (!available || restoreIncomplete || timer != null) return;
  const delay = Math.max(WRITE_DELAY_MS, lastWriteAt + MIN_WRITE_INTERVAL_MS - Date.now());
  timer = setTimeout(() => {
    timer = null;
    void flushDurableStore();
  }, delay);
}

/** The eviction plan durableSetItem follows when a durable write hits the quota. */
export type DurableQuotaRescue = {
  /** Prunable keys; asked once per failing write. */
  candidates(): string[];
  /** Frees one key and says whether anything went. */
  prune(key: string): boolean;
};

let quotaRescue: DurableQuotaRescue | null = null;

/** Registered by the entry once during boot, before any durable write; importing must not do it. */
export function setDurableQuotaRescue(rescue: DurableQuotaRescue | null): void {
  quotaRescue = rescue;
}

/** Realm-independent: an error from another realm fails `instanceof DOMException`. */
export function isQuotaError(error: unknown): boolean {
  try {
    const { name, code } = error as { name?: unknown; code?: unknown };
    return (
      name === "QuotaExceededError" ||
      name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      code === 22 ||
      code === 1014
    );
  } catch {
    return false;
  }
}

function writeWithQuotaRescue(key: string, value: string): void {
  let firstError: unknown;
  let hasFailed = false;
  let pending: string[] | null = null;
  for (;;) {
    try {
      localStorage.setItem(key, value);
      return;
    } catch (error) {
      if (!hasFailed) {
        hasFailed = true;
        firstError = error;
      }
      if (!isQuotaError(error)) throw error;
      const rescue = quotaRescue;
      if (!rescue) throw firstError;
      if (pending === null) {
        // Asked once: the failing key is dropped so a retry cannot remove its own old value.
        let candidates: string[] = [];
        try {
          candidates = rescue.candidates();
        } catch {
          // An unreadable enumeration is no plan; the store's first refusal stands.
        }
        pending = candidates.filter((candidate) => candidate !== key);
      }
      let freed = false;
      while (!freed && pending.length > 0) freed = rescue.prune(pending.shift()!);
      // Out of candidates, the store's first refusal is the one reported; later ones are noise.
      if (!freed) throw firstError;
    }
  }
}

/** localStorage.setItem for a durable key; throws like setItem when storage refuses the value. */
export function durableSetItem(key: string, value: string): void {
  // A durable write is the user's data, so spend caches on it before failing. Without this the
  // raw QuotaExceededError surfaces in whatever dialog asked for the write, such as the
  // connect-home-server form, even though the store is full of caches it may evict.
  writeWithQuotaRescue(key, value);
  syncDurableStore();
}

/** Keys a previous boot still owes: the file's metadata and the localStorage fallback, unioned.
 *  Names without a string value in the file are stale and dropped. */
function pendingRestoreKeys(file: Record<string, unknown>): Set<string> {
  const pending = new Set<string>();
  const add = (name: unknown) => {
    if (typeof name === "string" && isDurableKey(name) && typeof file[name] === "string") {
      pending.add(name);
    }
  };
  const meta = file[PENDING_RESTORE_KEY];
  if (Array.isArray(meta)) for (const name of meta) add(name);
  try {
    const raw = localStorage.getItem(LOCAL_PENDING_KEY);
    const local: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(local)) for (const name of local) add(name);
  } catch {
    // A corrupt local copy is empty; the file's list still counts.
  }
  return pending;
}

/** Priority keys first, then the rest in file order. */
function restoreOrder(file: Record<string, unknown>): string[] {
  const keys = Object.keys(file).filter(
    (key) => isDurableKey(key) && typeof file[key] === "string",
  );
  const priority = RESTORE_PRIORITY.filter((key) => keys.includes(key));
  return [...priority, ...keys.filter((key) => !RESTORE_PRIORITY.includes(key))];
}

/** Reconciles localStorage with user-data.json once at startup, before any reader runs. */
export async function loadDurableStore(): Promise<void> {
  if (loaded) return;
  loaded = true;
  let file: Record<string, unknown> = {};
  let payload: string | null;
  try {
    payload = await invoke<string | null>("user_data_read");
    available = true;
  } catch (readError) {
    // IO failure: without the file there is nothing to verify, and an unreadable file must never
    // be overwritten from localStorage.
    restoreIncomplete = true;
    console.warn(
      "[durable-store] user-data.json could not be read; leaving it untouched",
      readError,
    );
    return;
  }
  try {
    const parsed: unknown = payload ? JSON.parse(payload) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      file = parsed as Record<string, unknown>;
    }
  } catch (parseError) {
    // Corrupt payload, not an IO failure: localStorage is the complete copy, so treat the file
    // as empty and let the normal path below rewrite it from localStorage.
    file = {};
    console.warn(
      "[durable-store] user-data.json is corrupt; rewriting it from localStorage",
      parseError,
    );
  }
  const pending = pendingRestoreKeys(file);
  let restored = true;
  let restoreError: unknown;
  const failed = new Set<string>();
  let reconciled = false;
  try {
    if (localStorage.getItem(MARKER_KEY) == null) {
      reconciled = true;
      for (const key of restoreOrder(file)) {
        const value = file[key] as string;
        // The file wins only for keys a failed restore still owes. Every other key with a local
        // value keeps it, so a stale file cannot roll a live store back.
        if (localStorage.getItem(key) != null && !pending.has(key)) continue;
        try {
          writeWithQuotaRescue(key, value);
        } catch (error) {
          restored = false;
          failed.add(key);
          if (restoreError === undefined) restoreError = error;
        }
      }
    }
  } catch (error) {
    restored = false;
    restoreError = error;
    for (const key of Object.keys(file)) {
      if (isDurableKey(key) && typeof file[key] === "string") failed.add(key);
    }
  }
  if (!restored) {
    restoreIncomplete = true;
    // Only keys that failed this boot are recorded: names that fit again are dropped, so a later
    // edit to them is not rolled back. The file's own content keeps every durable value; when
    // user_data_write rejects, a localStorage copy lets the rescue spend a cache for the list.
    const owed = [...failed];
    let recorded = false;
    try {
      await invoke("user_data_write", {
        content: JSON.stringify({ ...file, [PENDING_RESTORE_KEY]: owed }),
      });
      recorded = true;
      try {
        localStorage.removeItem(LOCAL_PENDING_KEY);
      } catch {
        // The stale copy only adds names; the file list is authoritative now.
      }
    } catch {
      // Fall through to the local copy.
    }
    if (!recorded) {
      try {
        writeWithQuotaRescue(LOCAL_PENDING_KEY, JSON.stringify(owed));
      } catch (error) {
        console.warn("[durable-store] could not record the keys still pending restore", error);
      }
    }
    console.warn(
      "[durable-store] restore incomplete; user-data.json is left untouched for this session and the restore retries next boot",
      restoreError,
    );
    return;
  }
  try {
    localStorage.removeItem(LOCAL_PENDING_KEY);
  } catch {
    // The store completed its restore; a leftover local copy is harmless.
  }
  if (reconciled) {
    try {
      // The marker means the file and this store are in step. A partial restore returned above
      // with it unset, so user-data.json is never overwritten by a partial localStorage.
      writeWithQuotaRescue(MARKER_KEY, "1");
    } catch (error) {
      // Every key is back; a missing marker only makes the next boot reconcile again.
      console.warn("[durable-store] could not write the durable-store marker", error);
    }
  }
  await flushDurableStore();
  window.addEventListener("pagehide", () => void flushDurableStore());
}
