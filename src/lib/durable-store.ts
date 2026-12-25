import { invoke } from "@tauri-apps/api/core";
import { setItemOrThrow } from "@/lib/storage-recovery";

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
  "harbor.manualunwatched.told.v1",
  "harbor.manualwatched.at.v1",
  "harbor.manualwatched.fromremote.v1",
  "harbor.manualwatched.unsent.v1",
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
  // Films and titles marked watched, who in the house has watched what, and cards that were put away.
  "harbor.moviewatched.v1",
  "harbor.watchedFlag.v1",
  "harbor.watchedby.v1",
  "harbor.cw.dismissed.v1",
  "harbor.cw.dismissed.private.v1",
  "harbor.newEpisodes.dismissed",
  // Where each person has stopped (not harbor.resume, which the trackers fill again).
  "harbor.resume.v1",
  "harbor.resume.private.v1",
  // Your ratings (harbor.ratings.of.<profile>.<account>, before that harbor.ratings.v1 and harbor.ratings.<profile>)
  // and their import receipts.
  "harbor.ratings",
  // Manga reading position per title and the chapters marked read, one key per profile.
  "harbor.mangaread.v1",
  "harbor.mangaread.chapters.v1",
  // Bookmarks and annotations made in the manga and eBook readers (not eBook line positions or resume points).
  "harbor.mangabookmarks.v1",
  "harbor.ebook.bookmarks.v1",
  "harbor.ebook.annotations.v1",
  // The eBook library, and what only its record knows of manga pages on the disk. Sources of both stay local:
  // their address can hold a login.
  "harbor.ebook.library.v1",
  "harbor.ebook.favorites.v1",
  "harbor.ebook.read-later.v1",
  "harbor.ebook.tracking.v1",
  "harbor.ebook.local-details.v1",
  "harbor.manga.downloads.v1",
  "harbor.manga.downloads.meta.v1",
  "harbor.manga.downloads.dir.v1",
  // The queue, release reminders and favorite teams.
  "harbor.queue.v2",
  "harbor.reminders.v1",
  "harbor.sports.favourites.v1",
  // Saved games, keyed harbor.games.saved.v1:<profile>.
  "harbor.games.saved.v1",
  // Games library choices per profile: collections, Steam imports, pins and covers, custom games and notes.
  "harbor.games.collections.v1",
  "harbor.games.steam-imports.v1",
  "harbor.games.presentation.v1",
  "harbor.games.custom.v1",
  "harbor.games.notes.v1",
  "harbor.games.save-folders.v1",
  // Installed addons (manifests slimmed), the disabled set and the display order.
  "harbor.installed-addons",
  "harbor.addons.disabled",
  "harbor.addonOrder",
  // Live TV playlists (logins stay in secrets.json, except one that is part of the path), favorites, pinned
  // channels, guides chosen by hand and per-playlist group and country choices.
  "harbor.iptv.playlists.v1",
  "harbor.iptv.epgmap.v1",
  "harbor.iptv.favorites.v2",
  "harbor.iptv.pins.v1",
  "harbor.iptv.groupPrefs.v1",
  "harbor.iptv.countryPrefs.v1",
  // Sports reminders and streams attached to leagues or games.
  "harbor.sports.reminders.v1",
  "harbor.sports.sources.v1",
  // Discovery queue saves and blocks (not the snoozes), votes, and the taste learned from them.
  "harbor.feed-prefs.v2",
  "harbor.discover.v1",
  "harbor.feed.saved",
  "harbor.feed.blocked",
  // Layout and presets: rows of a page, pinned catalogs, detail sections, player layouts, stream badges, subtitle
  // presets, hover styles, music EQ.
  "harbor.pageRows",
  "harbor.pagecollrows.v1",
  "harbor.player.chrome.profiles.v1",
  "harbor.streamBadges.v1",
  "harbor.pinnedcatalogs.v1",
  "harbor.detailLayout",
  // Episode heatmap preferences apply to every series and must survive app restarts.
  "harbor.episodeHeatmap",
  "harbor.sub.presets.v1",
  "harbor.custom-hover.v1",
  "harbor.music.listening-profiles.v1",
  // Home-server connections (tokens stay in secrets.json), auto-download series and kids' quiz stars.
  "harbor.media-server.connections.v1",
  "harbor.auto-download.v1",
  "harbor.kids.learn.v1",
];

// Exact keys, not prefixes: the profile roster the per-profile keys belong to, the onboarding flags (not harbor.onboarding.bp)
// and the mark that everybody has their own hidden cards now, without which they would be handed out once more.
const DURABLE_KEYS = [
  "harbor.profiles.v1",
  "harbor.onboarding",
  "harbor.cw.dismissed.private-migrated.v1",
];

// Set once this WebView profile has been reconciled with user-data.json; without it the file's keys are restored.
export const DURABLE_MARKER_KEY = "harbor.durable-store.v1";
const WRITE_DELAY_MS = 300;
// Some durable keys change on every autosave tick, so scheduled writes are spaced out; pagehide still flushes at once.
const MIN_WRITE_INTERVAL_MS = 10_000;

let available = false;
let loaded = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let writeChain: Promise<void> = Promise.resolve();
let lastWriteAt = -Infinity;
/** What user-data.json holds, as far as it can be read. */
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

/** Puts back what the storage has lost. The marker is gone when it was emptied, also while Harbor runs. */
function restoreLost(): void {
  if (localStorage.getItem(DURABLE_MARKER_KEY) != null) return;
  for (const [key, value] of Object.entries(JSON.parse(lastContent ?? "{}"))) {
    if (isDurableKey(key) && typeof value === "string" && localStorage.getItem(key) == null) {
      localStorage.setItem(key, value);
    }
  }
  localStorage.setItem(DURABLE_MARKER_KEY, "1");
}

async function writeSnapshot(): Promise<void> {
  if (!available) return;
  try {
    restoreLost();
  } catch (error) {
    // The file may be all there is, so it stays as it is.
    console.warn("[durable-store] could not restore durable keys", error);
    return;
  }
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
  writeChain = writeChain.then(writeSnapshot);
  return writeChain;
}

/** Schedules a write after durable keys changed in localStorage, including direct removals. */
export function syncDurableStore(): void {
  if (!available || timer != null) return;
  const delay = Math.max(WRITE_DELAY_MS, lastWriteAt + MIN_WRITE_INTERVAL_MS - Date.now());
  timer = setTimeout(() => {
    timer = null;
    void flushDurableStore();
  }, delay);
}

/** Writes a durable key. Caches make room for it; throws when that is not enough. */
export function durableSetItem(key: string, value: string): void {
  setItemOrThrow(key, value);
  syncDurableStore();
}

/** Removes everything whose name `goes` says yes to. */
export function removeNames(goes: (name: string) => boolean): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const name = localStorage.key(i);
      if (name && goes(name)) localStorage.removeItem(name);
    }
  } catch {}
  syncDurableStore();
}

/** Reconciles localStorage with user-data.json once at startup, before any reader runs. */
export async function loadDurableStore(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await invoke<string | null>("user_data_read");
    available = true;
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) lastContent = raw;
  } catch (error) {
    if (!available) return;
    console.warn(
      "[durable-store] user-data.json is unreadable; rewriting it from localStorage",
      error,
    );
  }
  await flushDurableStore();
  window.addEventListener("pagehide", () => void flushDurableStore());
}
