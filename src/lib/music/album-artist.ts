import type { MusicArtistRef, MusicCatalogItem } from "./types";

/** The page of an album's artist where the provider names it; a name alone can lead to a namesake. */
export function albumArtist(item: MusicCatalogItem): MusicArtistRef | undefined {
  if (item.kind !== "album" || !item.artistId) return undefined;
  return { id: item.artistId, connectorId: item.connectorId, name: item.artist, exact: true };
}
