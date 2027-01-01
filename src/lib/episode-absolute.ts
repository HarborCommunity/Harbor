// Maps each regular season to the number of regular episodes that come before it; specials (season 0) get no entry.
export function seasonOffsets(
  counts: Iterable<readonly [season: number, count: number]>,
): Map<number, number> {
  const bySeason = new Map<number, number>();
  for (const [season, count] of counts) {
    if (season >= 1 && count > 0) bySeason.set(season, Math.max(bySeason.get(season) ?? 0, count));
  }
  const out = new Map<number, number>();
  let running = 0;
  for (const [season, count] of [...bySeason].sort((a, b) => a[0] - b[0])) {
    out.set(season, running);
    running += count;
  }
  return out;
}

export function absoluteNumberFor(
  offsets: ReadonlyMap<number, number>,
  season: number,
  episode: number,
): number | undefined {
  if (season < 1 || episode < 1) return undefined;
  const offset = offsets.get(season);
  return offset == null ? undefined : offset + episode;
}

/** The episode's number counted across the show's seasons, for files that name no season. */
export function absoluteNumberInVideos(
  videos: ReadonlyArray<{ season?: number | null }> | undefined,
  season: number | null | undefined,
  episode: number | null | undefined,
): number | null {
  // Addons send this list, so it can be anything and an entry can be missing.
  if (!Array.isArray(videos) || season == null || episode == null) return null;
  const counts = new Map<number, number>();
  for (const s of videos.map((video) => video?.season))
    if (s != null) counts.set(s, (counts.get(s) ?? 0) + 1);
  return absoluteNumberFor(seasonOffsets(counts), season, episode) ?? null;
}

/** That number where its own season has no episode of the same number, so a file named with it can mean nothing else. */
export function absoluteNumberPastSeason(
  videos:
    | ReadonlyArray<{ season?: number | null; episode?: number | null; number?: number | null }>
    | undefined,
  season: number | null | undefined,
  episode: number | null | undefined,
): number | null {
  const absolute = absoluteNumberInVideos(videos, season, episode);
  if (absolute == null) return null;
  const own = videos!.filter((video) => video?.season === season);
  const last = Math.max(own.length, ...own.map((video) => video.episode ?? video.number ?? 0));
  return absolute > last ? absolute : null;
}

// The absolute number is only worth a label where it differs from the in-season number.
export function distinctAbsolute(
  absolute: number | null | undefined,
  episode: number,
): number | null {
  return absolute != null && absolute > 0 && absolute !== episode ? absolute : null;
}
