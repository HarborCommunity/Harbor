/**
 * One shared place for the resolved poster of each season of a title.
 *
 * The detail page, the season explorer and the player each see a different copy
 * of a title's metadata. A season poster that one of them resolves can be missing
 * from the snapshot another one holds. Every source writes here, and the Discord
 * card reads from here first, so the cover uses the selected season cover.
 */

export type SeasonPosterMap = Record<string | number, string>;

const posters = new Map<string, Map<number, string>>();
const listeners = new Set<() => void>();
let version = 0;

/** The stable key for a meta id: no season or episode suffix. */
export function posterMetaKey(id: string | undefined): string | undefined {
  if (!id) return undefined;
  const value = id.trim();
  if (!value) return undefined;
  if (/^tt\d+/.test(value)) return value.split(":")[0];
  if (/^(kitsu|mal|anilist|anidb):\d+/.test(value)) return value.split(":").slice(0, 2).join(":");
  return value;
}

function notify(): void {
  version += 1;
  for (const fn of listeners) fn();
}

/** Add or update season posters for one title. Missing seasons keep their old value. */
export function registerSeasonPosters(
  metaIds: Array<string | undefined>,
  map: SeasonPosterMap | undefined | null,
): void {
  if (!map) return;
  let changed = false;
  for (const id of metaIds) {
    const key = posterMetaKey(id);
    if (!key) continue;
    for (const [rawSeason, url] of Object.entries(map)) {
      const season = Number(rawSeason);
      if (!Number.isInteger(season) || season < 0) continue;
      if (typeof url !== "string" || !url.trim()) continue;
      let slot = posters.get(key);
      if (!slot) {
        slot = new Map();
        posters.set(key, slot);
      }
      if (slot.get(season) !== url) {
        slot.set(season, url);
        changed = true;
      }
    }
  }
  if (changed) notify();
}

export function registerSeasonPoster(
  metaIds: Array<string | undefined>,
  season: number | null | undefined,
  url: string | null | undefined,
): void {
  if (season == null || !Number.isInteger(season) || season < 0 || !url) return;
  registerSeasonPosters(metaIds, { [season]: url });
}

/** The best known poster for one season, from the first id that has it. */
export function lookupSeasonPoster(
  metaIds: Array<string | undefined>,
  season: number | null | undefined,
): string | undefined {
  if (season == null || !Number.isInteger(season) || season < 0) return undefined;
  for (const id of metaIds) {
    const key = posterMetaKey(id);
    if (!key) continue;
    const hit = posters.get(key)?.get(season);
    if (hit) return hit;
  }
  return undefined;
}

export function subscribeSeasonPosters(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Bump value for React's useSyncExternalStore. */
export function seasonPosterVersion(): number {
  return version;
}
