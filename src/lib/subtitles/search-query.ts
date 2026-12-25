import type { StreamHints } from "./stream-hints";
import type { SubSearchQuery } from "./types";

export function subtitleSearchLabel(target: {
  title: string;
  year?: string;
  season?: number;
  episode?: number;
}): string {
  const name = target.year ? `${target.title} (${target.year})` : target.title;
  if (target.season == null || target.episode == null) return name;
  return `${name} S${String(target.season).padStart(2, "0")}E${String(target.episode).padStart(2, "0")}`;
}

/** The buttons show season 1 for an anime counted without seasons, so there it means the playing episode. */
export function countedLikePlaying<
  T extends { imdbId: string; title: string; season?: number; episode?: number },
>(next: T, playing: T): T {
  const sameShow = (next.imdbId || next.title) === (playing.imdbId || playing.title);
  const seasonless = playing.season == null && next.season === 1;
  const sameEpisode = playing.episode != null && next.episode === playing.episode;
  return sameShow && seasonless && sameEpisode ? { ...next, season: undefined } : next;
}

/** An absolute anime episode is still a series episode, even without a season. */
export function normalizeSubtitleSearchQuery(query: SubSearchQuery): SubSearchQuery {
  return query.episode != null ? { ...query, type: "series" } : query;
}

/** IMDb providers need their mapped episode coordinates, not entry-relative anime numbering. */
export function subtitleProviderQuery(query: SubSearchQuery): SubSearchQuery {
  const q = normalizeSubtitleSearchQuery(query);
  const ids = [...(q.candidateIds ?? []), q.stremioId ?? ""];
  const mapped = ids
    .map((id) => /^(tt\d+):(\d+):(\d+)$/.exec(id))
    .filter((match) => match !== null);
  const imdb = q.imdbId?.replace(/^(\d+)$/, "tt$1");
  const matching = mapped.filter((match) => !imdb || match[1] === imdb);
  const unique = new Map(matching.map((match) => [match[0], match]));
  // Conflicting mappings must not silently select another show or episode.
  if (q.episode != null && unique.size === 1) {
    const match = [...unique.values()][0];
    return { ...q, imdbId: match[1], season: Number(match[2]), episode: Number(match[3]) };
  }
  return q;
}

/** What a search ranks its rows by. The title only tells which words of a release name are no tags. */
export function subtitleSearchHints(
  query: SubSearchQuery,
  playing:
    | (Omit<StreamHints, "title" | "season" | "episode"> & { filename?: string | null })
    | null,
): StreamHints {
  const { season, episode } = subtitleProviderQuery(query);
  return {
    title: query.title ?? null,
    release: playing?.release ?? playing?.filename ?? null,
    releaseGroup: playing?.releaseGroup ?? null,
    labels: playing?.labels ?? null,
    source: playing?.source ?? null,
    resolution: playing?.resolution ?? null,
    season: season ?? null,
    episode: episode ?? null,
    absoluteEpisode: playing?.absoluteEpisode ?? null,
  };
}
