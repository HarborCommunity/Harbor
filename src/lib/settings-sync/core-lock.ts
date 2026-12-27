import { syncEnabled } from "@/lib/profile-sync/preference";
import { getSyncStatus } from "@/lib/profile-sync/status";
import type { Settings } from "@/lib/settings/types";
import { syncPlatform } from "./platform";

/**
 * The shared settings a phone can leave to the computer: choices made on a settings page. Shared
 * things that grow while using Harbor (lists, groups, pinned catalogs) or that a profile brings
 * along (hidden content, colour) are not here, so they can always be changed on the phone.
 */
export const CORE_SETTINGS: ReadonlyArray<keyof Settings> = [
  "uiLanguage",
  "region",
  "preferredLanguages",
  "requirePreferredLanguage",
  "homeLanguages",
  "tmdbLanguage",
  "tmdbImageLangs",
  "animeTitleLanguage",
  "translateTitles",
  "translateDescriptions",
  "translateMissingText",
  "preferredAudioLangs",
  "preferredSubLangs",
  "secondarySubLang",
  "trackBlockWords",
  "streaming",
  "animeWatchedThreshold",
  "nonAnimeWatchedThreshold",
  "episodeOrderProvider",
  "cwSources",
  "cwPerProfile",
  "hideSpoilers",
  "spoilerHideThumbnails",
  "spoilerHideTitles",
  "spoilerHideDescriptions",
  "spoilerSkipNext",
  "blurEpisodes",
  "blurComments",
  "anilistBlurComments",
  "anilistAutoSync",
  "malAutoSync",
  "anilistCountRewatches",
  "malCountRewatches",
  "simklGranularFilters",
  "simklScrobbleEnabled",
  "publicmetadbScrobbleEnabled",
];

/** Without account sync the computer's choices would never arrive, so nothing is locked then. */
export function computerDecides(settings: Pick<Settings, "coreFromComputer">): boolean {
  return (
    settings.coreFromComputer &&
    syncPlatform() === "phone" &&
    syncEnabled() &&
    getSyncStatus().armed
  );
}

/** A change with any core setting in it. Its parts belong together, so none of it is made alone. */
export function touchesCore(patch: Partial<Settings>): boolean {
  return CORE_SETTINGS.some((key) => key in patch);
}
