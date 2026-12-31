import { lruSet } from "@/lib/cache";
import { registerCache } from "@/lib/memory-profiler";
import { loadStoredSettings } from "@/lib/settings/load";
import { get, getPosterImages } from "./tmdb-client";
import { noteOtherLogos } from "@/lib/logo-look-memory";
import { tmdbBackdropUrl, tmdbLogoUrl, tmdbPosterUrl } from "./tmdb-image-rungs";
import { imageLangParam, imageLangPriority, imageLangRanker } from "./tmdb-image-lang";

export type LogoEntry = { file_path: string; iso_639_1: string | null; vote_average?: number };

type TmdbBackdropEntry = {
  file_path: string;
  iso_639_1?: string | null;
  vote_average?: number;
};

export function textlessTmdbBackdrops(
  entries: TmdbBackdropEntry[] | undefined,
): TmdbBackdropEntry[] {
  return entries?.filter((entry) => entry.iso_639_1 === null && !!entry.file_path) ?? [];
}

export type PosterEntry = {
  file_path: string;
  iso_639_1?: string | null;
  vote_average?: number;
  vote_count?: number;
  width?: number;
  height?: number;
};

export type RawImages = {
  backdrops?: TmdbBackdropEntry[];
  logos?: LogoEntry[];
  posters?: PosterEntry[];
};

const MOVIE_ASSETS_MAX = 400;
const movieAssetsCache = new Map<string, RawImages>();
const movieAssetsInflight = new Map<string, Promise<RawImages | null>>();

registerCache("tmdb:movieAssets", () => movieAssetsCache.size);

function titlePath(metaId: string) {
  const match = metaId.match(/^tmdb:(movie|tv):(\d+)$/);
  return match && `${match[1]}/${match[2]}`;
}

function imagePath(metaId: string) {
  const path = titlePath(metaId);
  return path && `${path}/images`;
}

function assetKey(metaId: string, originalLang?: string | null) {
  return `${metaId}|${originalLang ?? ""}|${imageLangParam(originalLang)}`;
}

export function cachedPosterChoices(metaId: string, originalLang?: string | null): PosterEntry[] {
  const exact = movieAssetsCache.get(assetKey(metaId, originalLang))?.posters;
  if (exact?.length) return exact;
  // An add-on card may omit the original language used when caching the same title.
  for (const [key, assets] of movieAssetsCache) {
    if (key.startsWith(metaId + "|") && assets.posters?.length) return assets.posters;
  }
  return [];
}

export async function fetchPosterOriginalLanguage(key: string, metaId: string) {
  const path = titlePath(metaId);
  if (!path || !key) return undefined;
  const detail = await get<{ original_language?: string }>(key, path, {}, { retryOnError: true });
  const lang = detail?.original_language;
  return typeof lang === "string" ? lang.trim() || undefined : undefined;
}

/** TMDB filters by language on the server. The picker ranks languages after loading all posters. */
export async function fetchPosterChoices(key: string, metaId: string, retry = false) {
  const path = imagePath(metaId);
  if (!path || !key) return null;
  return getPosterImages(key, path, retry);
}

export async function fetchMovieAssets(
  key: string,
  metaId: string,
  originalLang?: string | null,
): Promise<RawImages | null> {
  if (!key) return null;
  const path = imagePath(metaId);
  if (!path) return null;
  const cacheKey = assetKey(metaId, originalLang);
  const cached = movieAssetsCache.get(cacheKey);
  if (cached) return cached;
  const inflight = movieAssetsInflight.get(cacheKey);
  if (inflight) return inflight;
  const p = get<RawImages>(key, path, {
    include_image_language: imageLangParam(originalLang),
  }).then((data) => {
    movieAssetsInflight.delete(cacheKey);
    if (data) lruSet(movieAssetsCache, cacheKey, data, MOVIE_ASSETS_MAX);
    return data;
  });
  movieAssetsInflight.set(cacheKey, p);
  return p;
}

export const pickLogo = (logos: LogoEntry[], originalLang?: string | null): string | undefined => {
  if (!logos?.length) return undefined;
  const rank = imageLangRanker(originalLang);
  const [best, ...rest] = logos
    .map((logo) => {
      const base = Math.max(0, rank(logo.iso_639_1)) * 100;
      const isPng = logo.file_path?.toLowerCase().endsWith(".png") ? 5 : 0;
      return { logo, score: base + isPng + (logo.vote_average ?? 0) };
    })
    .sort((a, b) => b.score - a.score)
    .map(({ logo }) => logo);
  const url = tmdbLogoUrl(best.file_path);
  if (url) {
    noteOtherLogos(
      url,
      rest
        .filter((l) => (l.iso_639_1 || null) === (best.iso_639_1 || null))
        .flatMap((l) => tmdbLogoUrl(l.file_path) ?? []),
    );
  }
  return url;
};

export async function tmdbLocalizedPoster(
  key: string,
  metaId: string,
  originalLang?: string | null,
): Promise<string | undefined> {
  const st = loadStoredSettings();
  const metaBase = (st.tmdbLanguage ?? "").split("-")[0]?.toLowerCase() ?? "";
  // Artwork language is an independent preference. Use its configured order first,
  // then the metadata language and stable fallbacks when no matching artwork exists.
  const want: string[] = [];
  const add = (c: string | null) => {
    const code = c ?? "";
    if (!want.includes(code)) want.push(code);
  };
  for (const c of imageLangPriority()) {
    if (c === null) {
      add(originalLang ? (originalLang.split("-")[0]?.toLowerCase() ?? null) : null);
      add(null);
    } else add(c);
  }
  if (metaBase) add(metaBase);
  add("en");
  add(originalLang ? (originalLang.split("-")[0]?.toLowerCase() ?? null) : null);
  add(null);
  if (want.length === 0) return undefined;
  const assets = await fetchMovieAssets(key, metaId, originalLang);
  const posters = assets?.posters ?? [];
  if (!posters.length) return undefined;
  const rank = (iso?: string | null) => {
    const i = want.indexOf(iso ?? "");
    return i === -1 ? -1 : want.length - i;
  };
  const best = [...posters].sort(
    (a, b) =>
      rank(b.iso_639_1) - rank(a.iso_639_1) || (b.vote_average ?? 0) - (a.vote_average ?? 0),
  )[0];
  return tmdbPosterUrl(best?.file_path);
}

const defaultPosterCache = new Map<string, string | null>();
registerCache("tmdb:defaultPoster", () => defaultPosterCache.size);

export async function tmdbDefaultPoster(key: string, metaId: string): Promise<string | undefined> {
  if (!key) return undefined;
  const path = imagePath(metaId);
  if (!path) return undefined;
  const cached = defaultPosterCache.get(metaId);
  if (cached !== undefined) return cached ?? undefined;
  const data = await get<RawImages>(key, path, {
    include_image_language: "en,null",
  }).catch(() => null);
  if (!data) return undefined;
  const posters = data.posters ?? [];
  const rank = (iso?: string | null) => (iso === "en" ? 2 : iso == null || iso === "" ? 1 : 0);
  const best = [...posters].sort(
    (a, b) =>
      rank(b.iso_639_1) - rank(a.iso_639_1) || (b.vote_average ?? 0) - (a.vote_average ?? 0),
  )[0];
  const url = tmdbPosterUrl(best?.file_path);
  lruSet(defaultPosterCache, metaId, url ?? null, MOVIE_ASSETS_MAX);
  return url;
}

export async function tmdbMovieImages(key: string, metaId: string): Promise<string[]> {
  const data = await fetchMovieAssets(key, metaId);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const b of [...(data?.backdrops ?? [])].sort(
    (a, b) =>
      Number(b.iso_639_1 === null) - Number(a.iso_639_1 === null) ||
      (b.vote_average ?? 0) - (a.vote_average ?? 0),
  )) {
    const url = tmdbBackdropUrl(b.file_path);
    if (!url || seen.has(b.file_path)) continue;
    seen.add(b.file_path);
    out.push(url);
    if (out.length >= 12) break;
  }
  return out;
}

export async function tmdbLogo(
  key: string,
  metaId: string,
  originalLang?: string | null,
): Promise<string | undefined> {
  const data = await fetchMovieAssets(key, metaId, originalLang);
  return pickLogo(data?.logos ?? [], originalLang);
}
