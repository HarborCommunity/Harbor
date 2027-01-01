import { meta as fetchMeta, narrowMediaType, type Meta } from "@/lib/cinemeta";
import { listLocalCw } from "@/lib/local-cw";
import { isKeyRefused } from "@/lib/providers/tmdb/refused-key";
import { get } from "@/lib/providers/tmdb/tmdb-client";
import { tmdbRefOf } from "@/lib/providers/tmdb/tmdb-details";
import { dropUnsafeCinemetaKids } from "@/views/kids/kids-filter";

const FAMILY = 10751;
const KIDS = 10762;
const ANIMATION = 16;
/** Horror and Thriller, which the rows of the kids page leave out as well (kids-specs.ts). */
const FRIGHTENING = [27, 53];
const FILMS = ["G", "PG"];
const SHOWS = ["TV-Y", "TV-Y7", "TV-Y7-FV", "TV-G", "TV-PG"];
const NOT_RATED = "NR";

type Asked = Pick<Meta, "id" | "type">;
type InCountry<T> = { results?: ({ iso_3166_1: string } & T)[] };
type Title = {
  adult?: boolean;
  genres?: { id: number }[];
  release_dates?: InCountry<{ release_dates?: { certification?: string }[] }>;
  content_ratings?: InCountry<{ rating?: string }>;
};

const inUs = <T>(all?: InCountry<T>) =>
  (all?.results ?? []).filter((one) => one.iso_3166_1 === "US");
const areAll = (ratings: (string | undefined)[], allowed: string[]) =>
  ratings.every((one) => !one || one === NOT_RATED || allowed.includes(one));

function isForChildren(kind: "movie" | "tv", title: Title): boolean {
  const has = (...ids: number[]) => !!title.genres?.some(({ id }) => ids.includes(id));
  if (title.adult || has(...FRIGHTENING)) return false;
  if (kind === "tv") {
    const ratings = inUs(title.content_ratings).map(({ rating }) => rating);
    // The rows bring shows that nobody has rated: TMDB cannot leave them out.
    return has(KIDS, FAMILY) && areAll(ratings, SHOWS);
  }
  const ratings = inUs(title.release_dates).flatMap((one) =>
    (one.release_dates ?? []).map(({ certification }) => certification),
  );
  return (
    has(FAMILY, ANIMATION) && areAll(ratings, FILMS) && ratings.some((one) => FILMS.includes(one!))
  );
}

/** Null: TMDB does not know the title, or has not answered. */
async function byTmdb(key: string, meta: Asked): Promise<boolean | null> {
  const ref = await tmdbRefOf(key, meta);
  if (!ref) return null;
  const { kind, id } = ref;
  const more = kind === "movie" ? "release_dates" : "content_ratings";
  const title = await get<Title>(key, `${kind}/${id}`, { append_to_response: more });
  return title && isForChildren(kind, title);
}

/** Without a key, or with one that TMDB refuses, the kids page goes by Cinemeta's genres. */
async function byCinemeta({ id, type }: Asked): Promise<boolean | null> {
  const full = await fetchMeta(narrowMediaType(type), id);
  return full && dropUnsafeCinemetaKids([full]).length > 0;
}

/**
 * Whether the child whose profile is open may have this title, by the limits of the rows for films on the
 * kids page (views/kids/kids-specs.ts), and for shows by their rating as well. When nobody can say it now,
 * only what the child has begun itself.
 */
export async function mayChildHave(key: string, meta: Asked): Promise<boolean> {
  let may = key ? await byTmdb(key, meta) : null;
  if (may === null && (!key || isKeyRefused(key))) may = await byCinemeta(meta);
  return may ?? listLocalCw(true).some(({ id }) => id === meta.id);
}
