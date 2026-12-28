import type { Meta } from "@/lib/cinemeta";

import { releaseYear } from "@/lib/release-info";
export function dropUnreleased(metas: Meta[]): Meta[] {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const yearNow = now.getUTCFullYear();
  return metas.filter((m) => {
    if (m.releaseDate) return m.releaseDate.slice(0, 10) <= today;
    const y = releaseYear(m.releaseInfo);
    return !Number.isFinite(y) || y <= yearNow;
  });
}

const UNSAFE_CINEMETA_GENRE = /^(action|biography|crime|history|horror|romance|thriller|war)$/i;

export function dropUnsafeGenres(metas: Meta[]): Meta[] {
  return metas.filter((meta) => !meta.adult);
}

export function dropUnsafeCinemetaKids(metas: Meta[]): Meta[] {
  return dropUnsafeGenres(metas).filter((meta) => {
    const genres = meta.genres ?? [];
    return (
      !genres.some((genre) => UNSAFE_CINEMETA_GENRE.test(genre.trim())) &&
      (genres.includes("Family") || (genres.includes("Animation") && genres.includes("Comedy")))
    );
  });
}

/** TMDB's genres: Family, and Kids for series. */
const FOR_CHILDREN = [10751, 10762];
/** Horror and Thriller, which the rows of the kids page leave out as well (kids-specs.ts). */
const FRIGHTENING = [27, 53];

/**
 * Out of a list that TMDB made for grown-ups, such as what others watched who watched this: only what
 * says that it is for children. TMDB sends no age with these lists.
 */
export function onlyForChildren(metas: Meta[], genres: Record<string, number[]> = {}): Meta[] {
  return dropUnsafeGenres(metas).filter(({ id }) => {
    const own = genres[id] ?? [];
    return (
      own.some((genre) => FOR_CHILDREN.includes(genre)) &&
      !own.some((genre) => FRIGHTENING.includes(genre))
    );
  });
}

/** What a child is offered when a film ends. Other lists than TMDB's name their genres in words, or none. */
export function nextForChildren(metas: Meta[], genres?: Record<string, number[]>): Meta[] {
  const out = dropUnreleased(metas);
  return genres ? onlyForChildren(out, genres) : dropUnsafeCinemetaKids(out);
}
