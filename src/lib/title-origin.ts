import { isAddonNativeMeta, persistableAddonOrigin, type AddonOrigin, type Meta } from "./cinemeta";
import { localCwEntryMerged } from "./local-cw";
import { namedImdbId, releaseOf } from "./streams/title-imdb-lookup";

/** What tells a title that is found by its name from others of that name. */
export type TitleOrigin = {
  addonOrigin?: AddonOrigin;
  releaseInfo?: string;
  imdb_id?: string;
  adult?: boolean;
};

/** What Continue Watching keeps of such a title, without the address of its addon. */
export function originOf(meta: Meta): TitleOrigin | undefined {
  const known = {
    releaseInfo: releaseOf(meta),
    imdb_id: namedImdbId(meta) ?? undefined,
    adult: meta.adult,
  };
  const hasTmdbId = meta.id.startsWith("tmdb:");
  if (!hasTmdbId && !isAddonNativeMeta(meta)) return undefined;
  const addonOrigin = persistableAddonOrigin(meta.addonOrigin);
  if (addonOrigin) return { addonOrigin, ...known };
  return hasTmdbId && Object.values(known).some((value) => value != null) ? known : undefined;
}

/** A card or a download only has a title's id and name; the rest is as it was when it was played. */
export function withSavedOrigin(meta: Meta): Meta {
  if (meta.addonOrigin) return meta;
  const played = localCwEntryMerged(meta.id);
  const saved = played?.origin;
  // A film and a series can share an id. Everything but a film is saved as a series.
  if (!saved || (played.type === "movie") !== (meta.type === "movie")) return meta;
  return {
    ...meta,
    addonOrigin: saved.addonOrigin,
    releaseInfo: meta.releaseInfo ?? saved.releaseInfo,
    imdb_id: meta.imdb_id ?? saved.imdb_id,
    adult: meta.adult ?? saved.adult,
  };
}
