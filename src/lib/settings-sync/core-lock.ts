import { syncEnabled } from "@/lib/profile-sync/preference";
import { getSyncStatus } from "@/lib/profile-sync/status";
import type { Settings } from "@/lib/settings/types";
import { copySources } from "./copy-platform";
import { syncPlatform } from "./platform";

/**
 * The shared settings a phone can leave to the computer, by the settings page they are on. Choices
 * only: shared things that grow while using Harbor (lists, groups, pinned catalogs) or that a
 * profile brings along (hidden content, colour) are not here, so the phone can always change them.
 */
export const CORE_BY_PAGE = {
  language: [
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
    "trackBlockWords",
  ],
  subtitles: ["preferredSubLangs", "secondarySubLang"],
  streaming: ["streaming"],
  player: ["animeWatchedThreshold", "nonAnimeWatchedThreshold"],
  library: [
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
  ],
  trackers: [
    "anilistBlurComments",
    "anilistAutoSync",
    "malAutoSync",
    "anilistCountRewatches",
    "malCountRewatches",
    "simklGranularFilters",
    "simklScrobbleEnabled",
    "publicmetadbScrobbleEnabled",
  ],
} as const satisfies Record<string, ReadonlyArray<keyof Settings>>;

export const CORE_SETTINGS: ReadonlyArray<keyof Settings> = Object.values(CORE_BY_PAGE).flat();

/** Whether the account knows a computer that could decide. */
export const hasComputer = () => copySources().includes("desktop");

/** Without account sync the computer's choices would never arrive, so nothing is locked then. */
export function computerDecides(settings: Pick<Settings, "coreFromComputer">): boolean {
  return (
    settings.coreFromComputer &&
    syncPlatform() === "phone" &&
    syncEnabled() &&
    getSyncStatus().armed &&
    hasComputer()
  );
}

/** A change with any core setting in it. Its parts belong together, so none of it is made alone. */
export function touchesCore(patch: Partial<Settings>): boolean {
  return CORE_SETTINGS.some((key) => key in patch);
}

/** What is left of a change that Harbor makes by itself, while the computer decides. */
export function withoutCore(patch: Partial<Settings>): Partial<Settings> {
  return Object.fromEntries(
    Object.entries(patch).filter(([key]) => !CORE_SETTINGS.includes(key as keyof Settings)),
  );
}
