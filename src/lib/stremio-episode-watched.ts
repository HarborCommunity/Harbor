import { isNuvioProviderActive } from "@/lib/active-profile-id";
import { readActiveStremioAuthKey } from "@/lib/auth";
import { cinemetaEnabled, meta as fetchCinemetaMeta, type Meta } from "@/lib/cinemeta";
import { manualEpisodeKeys } from "@/lib/manual-watched";
import { resolveMeta } from "@/lib/meta-resource";
import { cloudWriteId } from "@/lib/stremio";
import { noteUnsent } from "@/lib/stremio-unsent-marks";
import { setEpisodesWatchedStremio } from "@/lib/stremio-watched-sync";

const ANIME_ID = /^(kitsu|mal|anilist|anidb):/;

type Videos = NonNullable<Meta["videos"]>;

/**
 * The episodes by which the record of a title in the Stremio account counts.
 * `known` is a list that is there already, but it can have another numbering.
 */
export async function episodesOfRecord(
  authKey: string,
  cid: string,
  known: Videos | undefined,
): Promise<Videos | undefined> {
  const own = ({ id }: Videos[number]) => !cid.startsWith("tt") || !!id?.startsWith(`${cid}:`);
  if (known?.length && known.every(own)) return known;
  if (cid.startsWith("tt") && cinemetaEnabled())
    return (await fetchCinemetaMeta("series", cid))?.videos;
  // Without Cinemeta it is the list that the pages show.
  const found = await resolveMeta(authKey, "series", cid, {
    requireVideos: true,
    accept: ({ videos }) => !!videos?.some(own),
  });
  return found?.videos;
}

/** Resolves true when there is nothing to push or the push landed; false means it is sent again later. */
export async function syncSeriesWatchedToStremio(
  meta: Meta,
  imdbId?: string | null,
): Promise<boolean> {
  if (isNuvioProviderActive()) return true;
  const id = meta.id;
  if (ANIME_ID.test(id) || meta.type === "anime") return true;
  const authKey = readActiveStremioAuthKey();
  if (!authKey) return true;
  const imdb = imdbId?.startsWith("tt") ? imdbId : id.startsWith("tt") ? id : null;
  const cid = cloudWriteId(id, imdb, !!imdb);
  if (!cid) return true;

  const sent = noteUnsent(meta, cid);
  let marks = manualEpisodeKeys(id);
  const videos = await episodesOfRecord(authKey, cid, meta.videos).catch(() => undefined);
  if (!videos?.length) return false;

  // Another tick may have come meanwhile, but also another person with other ticks.
  if (readActiveStremioAuthKey() === authKey) marks = manualEpisodeKeys(id);
  const { watched, unwatched } = marks;
  const nothing = watched.size === 0 && unwatched.size === 0;
  const result =
    nothing ||
    (await setEpisodesWatchedStremio(authKey, meta, cid, videos, watched, unwatched).catch(
      () => false,
    ));
  if (result === false) return false;
  sent();
  return true;
}
