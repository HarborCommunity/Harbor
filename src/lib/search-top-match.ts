import type { Addon } from "./addons";
import type { Meta } from "./cinemeta";
import type { AnimeHit, SearchPerson, SearchResults } from "./search";
import { addonConfigurationKey } from "./addon-configuration-key";
import { metadataAddonKey, orderedMetadataAddons } from "./metadata-addons";
import { foldArabic, hasArabic, stripDiacritics } from "./music/search-normalize";
import { normalizeSearchQuery } from "./search-query";

// Compare titles without punctuation: "Bleach: Thousand-Year Blood War" and
// "Bleach Thousand Year Blood War" are the same result. Accents and Arabic vowel marks are often
// left out when typing. Other marks stay, since in Hindi, Thai or Japanese they make another letter.
export function titleKey(value: string): string {
  const plain = value.normalize("NFKC").toLowerCase();
  const letters = stripDiacritics(hasArabic(plain) ? foldArabic(plain) : plain)
    .replace(/['’‘`]/g, "")
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim();
  return letters || value.trim();
}

export function sameSearchTitle(name: string | null | undefined, query: string): boolean {
  if (!name) return false;
  return titleKey(name) === titleKey(query);
}

export function matchPersonForQuery(
  people: SearchPerson[] | undefined,
  query: string,
  title?: SearchResults["topMatch"],
): SearchPerson | null {
  const person = people?.[0];
  const wanted = titleKey(query);
  if (!person?.profile || wanted.length < 3) return null;
  const name = titleKey(person.name);
  if (name === wanted) return person;
  if (sameSearchTitle(title?.meta.name, query)) return null;
  return name.startsWith(wanted) ? person : null;
}

function animeYear(hit: AnimeHit): number {
  const year = Number(hit.year);
  return Number.isFinite(year) && year > 0 ? year : Number.POSITIVE_INFINITY;
}

/** AniList says "MUSIC", Jikan "Music" and Kitsu "music". */
export function isMusicVideo(hit: AnimeHit): boolean {
  return hit.format?.toLowerCase() === "music";
}

/** The title an anime result opens, or null where nothing names one. */
export function animeHitMeta(hit: AnimeHit): Meta | null {
  const id = hit.kitsuId
    ? `kitsu:${hit.kitsuId}`
    : hit.malId
      ? `mal:${hit.malId}`
      : hit.anilistId
        ? `anilist:${hit.anilistId}`
        : null;
  if (!id) return null;
  return {
    id,
    type: "anime",
    name: hit.name,
    poster: hit.poster ?? undefined,
    background: hit.background ?? hit.poster ?? undefined,
    description: hit.overview,
    releaseInfo: hit.year ?? undefined,
    imdbRating: hit.score > 0 ? hit.score.toFixed(1) : undefined,
    malId: hit.malId || undefined,
    animeFormat: hit.format ?? undefined,
  } as Meta;
}

/** `films` are the names in each list of films or series that was found, the best hit first. */
export function animeTopMatch(
  anime: AnimeHit[],
  query: string,
  films: (string | undefined)[][] = [],
): SearchResults["topMatch"] {
  const wanted = titleKey(query);
  if (!wanted) return null;
  const filmKeys = films.map((list) => list.map((name) => titleKey(name ?? "")));
  const sameFilm = filmKeys.some((list) => list.includes(wanted));
  const exact = anime.find((a) => titleKey(a.name) === wanted && !(sameFilm && isMusicVideo(a)));
  const animeKeys = anime.map((a) => titleKey(a.name)).filter((name) => name.startsWith(wanted));
  // The best hit tells whose word it is: Spider-Man for "spider", but for "demon slayer" the anime
  // itself or a film named after it, whatever else follows further down.
  const filmLeads = filmKeys.some((list) => {
    const best = list.find((name) => name.startsWith(wanted));
    return !!best && !animeKeys.some((own) => `${best} `.startsWith(`${own} `));
  });
  if (!exact && (sameFilm || filmLeads)) return null;
  const prefix = anime.filter((a) => wanted.length >= 4 && titleKey(a.name).startsWith(wanted));
  // A franchise prefix like "rascal does not dream of" matches several entries;
  // use the oldest, which is the franchise's base series, not the newest cour.
  const earliest = prefix.sort((a, b) => animeYear(a) - animeYear(b))[0];
  const contains =
    wanted.split(" ").length >= 2 ? anime.filter((a) => titleKey(a.name).includes(wanted)) : [];
  const hit = exact ?? earliest ?? (contains.length === 1 ? contains[0] : undefined);
  const meta = hit && animeHitMeta(hit);
  if (!meta) return null;
  return {
    kind: "series",
    meta,
    popularity: 0,
    backdrop: hit.background ?? hit.poster ?? undefined,
    overview: hit.overview,
    voteAverage: hit.score > 0 ? hit.score : undefined,
  };
}

/** The title of exactly the typed name, the better placed one, and a film before a series. */
export function exactTopMatch(
  movies: Meta[],
  series: Meta[],
  query: string,
): SearchResults["topMatch"] {
  const placeIn = (list: Meta[]) => {
    const at = list.findIndex((m) => sameSearchTitle(m.name, query));
    return at < 0 ? Infinity : at;
  };
  const isMovie = placeIn(movies) <= placeIn(series);
  const meta = isMovie ? movies[placeIn(movies)] : series[placeIn(series)];
  if (!meta) return null;
  return {
    kind: isMovie ? "movie" : "series",
    meta,
    popularity: 0,
    backdrop: meta.background,
    overview: meta.description,
  };
}

export function addonsBeforeTmdb(addons: Addon[], chain: string[]): Addon[] {
  const tmdbAt = chain.indexOf("tmdb");
  if (tmdbAt <= 0) return [];
  const keys = new Set(
    chain
      .slice(0, tmdbAt)
      .filter((id) => id.startsWith("addon:"))
      .map((id) => id.slice("addon:".length)),
  );
  return addons.filter((addon) => keys.has(metadataAddonKey(addon)));
}

export function prioritizedTopMatch({
  chain,
  tmdbTop,
  addonTop,
  earlyAddonTop,
  tmdbEnabled,
}: {
  chain: string[];
  tmdbTop: SearchResults["topMatch"];
  addonTop: SearchResults["topMatch"];
  earlyAddonTop: SearchResults["topMatch"];
  tmdbEnabled: boolean;
}): SearchResults["topMatch"] {
  // The explicit TMDB toggle takes precedence over the metadata source order.
  if (tmdbEnabled && tmdbTop) return tmdbTop;
  if (chain.length === 0) return tmdbEnabled ? (tmdbTop ?? addonTop) : addonTop;
  const tmdbAt = chain.indexOf("tmdb");
  if (tmdbAt < 0) return addonTop;
  return earlyAddonTop ?? (tmdbEnabled ? tmdbTop : null) ?? addonTop;
}

export function addonTopMatch(
  addons: Addon[],
  metas: Meta[],
  query: string,
  order?: string[],
): SearchResults["topMatch"] {
  const wanted = normalizeSearchQuery(query);
  for (const addon of orderedMetadataAddons(addons, order)) {
    const key = metadataAddonKey(addon);
    const matches = metas.filter((meta) => {
      if (
        !meta.id ||
        !meta.name ||
        meta.isCollection ||
        !["movie", "series", "anime"].includes(meta.type)
      )
        return false;
      const origin = meta.addonOrigin;
      if (!origin) return false;
      const originKey =
        origin.configurationKey ?? (origin.base ? addonConfigurationKey(origin.base) : undefined);
      return originKey ? originKey === key : origin.id === addon.manifest.id;
    });
    const score = (meta: Meta) => {
      const name = normalizeSearchQuery(meta.name);
      return name === wanted ? 2 : name.startsWith(wanted) ? 1 : 0;
    };
    matches.sort((a, b) => score(b) - score(a));
    const meta = matches[0];
    if (meta)
      return {
        kind: meta.type === "movie" ? "movie" : "series",
        meta,
        popularity: 0,
        backdrop: meta.background,
        overview: meta.description,
      };
  }
  return null;
}
