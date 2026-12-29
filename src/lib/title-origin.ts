import { isAddonNativeMeta, persistableAddonOrigin, type AddonOrigin, type Meta } from "./cinemeta";
import { localCwEntryMerged } from "./local-cw";
import { namedImdbId, releaseOf } from "./streams/title-imdb-lookup";

/** What tells an addon's title from others of its name. */
export type TitleOrigin = { addonOrigin: AddonOrigin; releaseInfo?: string; imdb_id?: string };

/** What Continue Watching keeps of an addon's title, without the address of the addon. */
export function originOf(meta: Meta): TitleOrigin | undefined {
  const addonOrigin = isAddonNativeMeta(meta) && persistableAddonOrigin(meta.addonOrigin);
  if (!addonOrigin) return undefined;
  return { addonOrigin, releaseInfo: releaseOf(meta), imdb_id: namedImdbId(meta) ?? undefined };
}

/** A card or a download only has a title's id and name; the rest is as it was when it was played. */
export function withSavedOrigin(meta: Meta): Meta {
  const saved = meta.addonOrigin ? undefined : localCwEntryMerged(meta.id)?.origin;
  if (!saved) return meta;
  return {
    ...meta,
    addonOrigin: saved.addonOrigin,
    releaseInfo: meta.releaseInfo ?? saved.releaseInfo,
    imdb_id: meta.imdb_id ?? saved.imdb_id,
  };
}
