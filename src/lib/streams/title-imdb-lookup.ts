import { idPrefixList } from "@/lib/addon-id-prefixes";
import { addonBaseUrl } from "@/lib/addon-url";
import { addonBasesForOrigin, type Addon } from "@/lib/addons";
import {
  adultAddonsLeftOut,
  adultContentHidden,
  isAdultInstallation,
} from "@/lib/addons-store/adult-filter";
import { lruGet, lruSet } from "@/lib/cache";
import {
  cinemetaEnabled,
  hasEmbeddedStreams,
  isAddonNativeMeta,
  ownVideo,
  type Meta,
} from "@/lib/cinemeta";
import { addonOnlyMetadata } from "@/lib/metadata-policy";
import { recentFailures } from "@/lib/recent-failures";
import { safeFetch } from "@/lib/safe-fetch";
import type { PlayEpisode } from "@/lib/view";
import { isRetiredTorboxAddon, isStatusOnlyAddon, isStremioLocalAddon } from "./addon-detect";
import { isPluginAddon, PLUGIN_ADDON_PREFIX } from "./plugins/addon";
import { isCapstanId } from "./plugins/extension/detail";
import type { Stream } from "./types";

/** Shown beside sources that a title's name led to. */
export const FOUND_BY_NAME = "Found by its name, so these sources may belong to another title.";
/** The same where only copies on a home server were found that way. */
export const COPY_FOUND_BY_NAME =
  "Found by its name, so what is on your home server may be another title.";

export type TitleSearchEntry = { id?: string; name?: string; releaseInfo?: string };

// The picker waits for the search, so a slow answer counts as no match.
const SEARCH_LIMIT_MS = 5_000;
// The request itself goes on for longer, so that a late answer is still remembered.
const REQUEST_LIMIT_MS = 20_000;
const MAX_FOUND = 200;
const found = new Map<string, string>();
const unknown = recentFailures(MAX_FOUND);
const running = new Map<string, Promise<string | null>>();

/** Whether an addon with these stream types may be asked for a title of this type. */
function mayStream(types: unknown, type: string): boolean {
  // A saved title loses a type of the addon's own, so such an addon may still know it.
  return (
    Array.isArray(types) &&
    types.some((kind) => kind === type || (kind !== "movie" && kind !== "series"))
  );
}

/** Compared by address as well, since a title from a catalog page names the catalog instead. */
function listed(addon: Addon, { addonOrigin }: Meta): boolean {
  try {
    return addonBasesForOrigin([addon], addonOrigin).includes(addonBaseUrl(addon.transportUrl));
  } catch {
    return false;
  }
}

function streamsOwnId(addon: Addon, meta: Meta): boolean {
  // These are never asked for streams.
  if (isStatusOnlyAddon(addon) || isStremioLocalAddon(addon) || isRetiredTorboxAddon(addon)) {
    return false;
  }
  if (adultContentHidden() && !isPluginAddon(addon) && isAdultInstallation(addon)) return false;
  const { resources, idPrefixes, types } = addon.manifest;
  // The addon that listed the title is asked with the title's own id whatever its prefixes say.
  const listedIt = listed(addon, meta);
  return (resources ?? []).some((resource) => {
    const entry = typeof resource === "string" ? { name: resource, types } : resource;
    if (entry.name !== "stream") return false;
    if (listedIt && !entry.types?.length) return true;
    if (!mayStream(entry.types, meta.type)) return false;
    if (listedIt) return true;
    const own = idPrefixList(entry.idPrefixes);
    const prefixes = own.length > 0 ? own : idPrefixList(idPrefixes);
    // "tt" stands for IMDb ids, also when an id of the addon's own happens to start like that.
    return prefixes.some((prefix) => prefix !== "tt" && meta.id.startsWith(prefix));
  });
}

/** Whether no addon streams an addon's title, or this episode of it, by the ids it came with. */
export function needsImdbId(meta: Meta, addons: readonly Addon[], episode?: PlayEpisode): boolean {
  if (meta.type !== "movie" && meta.type !== "series") return false;
  const own = ownVideo(meta, episode);
  if (!isAddonNativeMeta(meta) || hasEmbeddedStreams(own && [own])) return false;
  // Anime ids have their own mapping to IMDb; kitsu and mal ones are no addon-native ids.
  if (/^(anilist|anidb):/.test(meta.id)) return false;
  if (isCapstanId(meta.id) || meta.addonOrigin?.base?.startsWith(PLUGIN_ADDON_PREFIX)) return false;
  // The video's own id is asked for as well. It may already be an IMDb one.
  const videoId = episode ? episode.videoId : meta.behaviorHints?.defaultVideoId;
  if (videoId && /^tt\d/.test(videoId)) return false;
  return addons.length > 0 && !addons.some((addon) => streamsOwnId(addon, meta));
}

/** The IMDb id that the addon itself gives for its title. */
export function namedImdbId(meta: Meta): string | null {
  const named: unknown = meta.imdb_id;
  return typeof named === "string" && /^tt\d+$/.test(named) ? named : null;
}

/** Cinemeta lists no adult titles, so it does not get their names. */
export function isAdultTitle(meta: Meta, addons: readonly Addon[]): boolean {
  if (meta.adult === true) return true;
  const known = [...addons, ...(adultAddonsLeftOut() as Addon[])];
  return known.some((a) => isAdultInstallation(a) && listed(a, meta));
}

/** Whether the IMDb id that a title needs has to be found by its name and year. */
export function titleLookupNeeded(
  meta: Meta,
  addons: readonly Addon[],
  episode?: PlayEpisode,
): boolean {
  if (!cinemetaEnabled() || namedImdbId(meta) || isAdultTitle(meta, addons)) return false;
  return needsImdbId(meta, addons, episode);
}

/** The IMDb id that a title's source list needs but its search can start without; a guess is told apart. */
export function imdbIdFoundByTitle(
  meta: Meta,
  addons: readonly Addon[] | null,
  imdbId: string | null,
  episode?: PlayEpisode,
  isGuess = false,
): string | undefined {
  if (!imdbId || !addons) return undefined;
  const counts = meta.id.startsWith("tmdb:") || needsImdbId(meta, addons, episode);
  return counts ? `${imdbId}${isGuess ? "?" : ""}` : undefined;
}

/** The year a title came out: a range such as 2017-2020 counts by its first year. */
function yearOf(releaseInfo: unknown): number | null {
  return Number(/\b(?:18|19|20)\d{2}\b/.exec(String(releaseInfo ?? ""))?.[0]) || null;
}

/** What says when a title came out: the first of its dates that names a year. */
export function releaseOf(meta: Meta): string | undefined {
  return [meta.releaseInfo, meta.releaseDate, meta.released].find((date) => yearOf(date) != null);
}

const nameKey = (name: string): string => name.normalize("NFC").trim().toLowerCase();

// Between numbers or single letters a plus belongs to the name: "1+1" is not "1/1".
const PLUS =
  /(?<=\d\s*|(?<![\p{L}\p{M}\p{N}])\p{L}\s*)\+(?=\s*(?:\d|\p{L}(?![\p{L}\p{M}\p{N}])))/gu;
// Without the sign between them two numbers would read as another one. A thousands separator may go.
const BETWEEN_NUMBERS = /(?<=\d)(?![.,]\d{3}(?!\d))[^\p{L}\p{M}\p{N}\s]+(?=\d)/gu;

const YEAR_IN_NAME = /\(((?:18|19|20)\d{2})\)/;

// Only these marks are accents. Others, as in Hindi or Japanese, make another letter, as do those of Cyrillic but for \u0451.
const ACCENTS =
  /(?![\u0306\u0308])[\u0300-\u036f]|(?<!\p{Script=Cyrillic})[\u0306\u0308]|(?<=[\u0415\u0435])\u0308/gu;

/** A name without what catalogs write differently: accents, punctuation, "&" and a year behind it. */
function looseKeys(name: string): string[] {
  const plain = name.normalize("NFKD").replace(ACCENTS, "").normalize("NFC");
  const bare = plain
    .toLowerCase()
    .replace(YEAR_IN_NAME, " ")
    .replace(/&/g, " and ")
    .replace(PLUS, " plus ")
    .replace(BETWEEN_NUMBERS, " ")
    .replace(/['\u2018\u2019]/g, "");
  const words = (text: string) => text.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
  // A sign is left out as often as it is replaced by a space.
  return [words(bare) || nameKey(name), words(bare.replace(/[^\p{L}\p{M}\p{N}\s]+/gu, ""))];
}

/** The letters and signs of a name, accents apart, without spaces and the year behind it. */
const signsOf = (name: string): string[] => [
  ...name.normalize("NFKD").toLowerCase().replace(YEAR_IN_NAME, "").replace(/\s+/g, ""),
];

/** Whether a name is the full one with nothing but signs left out, or the same. */
function mayBeShortFor(name: string, full: string): boolean {
  const signs = signsOf(name);
  let next = 0;
  for (const sign of signsOf(full)) if (sign === signs[next]) next += 1;
  return next === signs.length;
}

/** The year that a title is looked up with. */
export function titleYear(meta: Meta): number | null {
  return yearOf(releaseOf(meta)) ?? yearOf(YEAR_IN_NAME.exec(String(meta.name))?.[1]);
}

/** The IMDb id of the entry with this name, or null when it stays open which one is meant. */
export function pickImdbByTitle(
  entries: readonly (TitleSearchEntry | null)[],
  name: string,
  releaseInfo: string | undefined,
): string | null {
  const wanted = looseKeys(name).filter(Boolean);
  const fitting = new Set<string>();
  const named = new Map<string, Array<number | null>>();
  for (const entry of entries) {
    if (typeof entry?.id !== "string" || !/^tt\d+$/.test(entry.id)) continue;
    if (typeof entry.name !== "string") continue;
    if (!looseKeys(entry.name).some((key) => wanted.includes(key))) continue;
    const written = [entry.name, entry.name.replace(/&/g, "and")];
    if (written.some((full) => mayBeShortFor(name, full))) fitting.add(entry.id);
    named.set(entry.id, [...(named.get(entry.id) ?? []), yearOf(entry.releaseInfo)]);
  }
  const single = (ids: string[]) => {
    // Catalogs leave signs out but add none, so a sign in the name rules titles without it out.
    const best = ids.length > 1 ? ids.filter((id) => fitting.has(id)) : ids;
    return best.length === 1 ? best[0] : null;
  };
  const year = yearOf(releaseInfo) ?? yearOf(YEAR_IN_NAME.exec(name)?.[1]);
  if (year == null) return single([...named.keys()]);
  const yearsOff = (distance: number) =>
    [...named.keys()].filter((id) =>
      named.get(id)?.some((y) => y != null && Math.abs(y - year) === distance),
    );
  const exact = yearsOff(0);
  return single(exact.length > 0 ? exact : yearsOff(1));
}

/** Whether nothing but its name tells which title this is, so that a match may well be another one. */
export function onlyNameKnown(meta: Meta): boolean {
  return !namedImdbId(meta) && titleYear(meta) == null;
}

/** Whether any of these sources are there because the title was found by its name. */
export function shownByName(meta: Meta, streams: readonly Pick<Stream, "imdbByTitle">[]): boolean {
  return !namedImdbId(meta) && streams.some((s) => s.imdbByTitle);
}

/** The first entry with this very name whose year is unknown or at most one off. */
function firstNamed(
  entries: readonly (TitleSearchEntry | null)[],
  name: string,
  releaseInfo: string | undefined,
): string | null {
  const year = yearOf(releaseInfo);
  const fits = entries.find((entry) => {
    if (typeof entry?.id !== "string" || !/^tt\d+$/.test(entry.id)) return false;
    if (typeof entry.name !== "string" || nameKey(entry.name) !== nameKey(name)) return false;
    const listedYear = yearOf(entry.releaseInfo);
    return year == null || listedYear == null || Math.abs(listedYear - year) <= 1;
  });
  return fits?.id ?? null;
}

/** Null means that Cinemeta has no clear match; it throws when there was no answer. */
async function searchCinemeta(
  type: "movie" | "series",
  name: string,
  releaseInfo: string | undefined,
  loose: boolean,
): Promise<string | null> {
  const res = await safeFetch(
    `https://v3-cinemeta.strem.io/catalog/${type}/top/search=${encodeURIComponent(name)}.json`,
    { signal: AbortSignal.timeout(REQUEST_LIMIT_MS) },
  );
  if (!res.ok) throw new Error(`cinemeta ${res.status}`);
  const { metas } = (await res.json()) as { metas?: unknown };
  if (!Array.isArray(metas)) throw new Error("cinemeta sent no list");
  const clear = pickImdbByTitle(metas, name, releaseInfo);
  return clear ?? (loose ? firstNamed(metas, name, releaseInfo) : null);
}

// Not by `looseKeys`: an accent can decide which title is meant.
const searchKey = (type: string, name: string, releaseInfo: string | undefined, loose: boolean) =>
  JSON.stringify([type, nameKey(name), yearOf(releaseInfo), loose]);

/** Whether Cinemeta was just asked for an addon's title without a clear match. */
export function isUnknownTitle(
  type: "movie" | "series",
  name: string,
  releaseInfo: string | undefined,
): boolean {
  return typeof name === "string" && unknown.has(searchKey(type, name, releaseInfo, false));
}

/** A title's IMDb id on Cinemeta; `loose` takes the first of several that fit. No match rests for a while, a failed search does not. */
export async function findImdbByTitle(
  type: "movie" | "series",
  name: string,
  releaseInfo: string | undefined,
  loose = false,
): Promise<string | null> {
  // An addon can send a number as the name, which has no trim().
  if (addonOnlyMetadata() || typeof name !== "string" || !name.trim()) return null;
  const key = searchKey(type, name, releaseInfo, loose);
  const known = lruGet(found, key);
  if (known) return known;
  if (unknown.has(key)) return null;
  let search = running.get(key);
  if (!search) {
    search = searchCinemeta(type, name, releaseInfo, loose)
      .then((id) => {
        if (id) lruSet(found, key, id, MAX_FOUND);
        else unknown.add(key);
        return id;
      })
      .catch(() => null)
      .finally(() => running.delete(key));
    running.set(key, search);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SEARCH_LIMIT_MS);
  });
  return Promise.race([search, limit]).finally(() => clearTimeout(timer));
}
