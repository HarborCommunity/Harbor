import { isNuvioProviderActive } from "@/lib/active-profile-id";
import { readActiveStremioAuthKey } from "@/lib/auth";
import { cinemetaEnabled, meta as fetchCinemetaMeta, type Meta } from "@/lib/cinemeta";
import { lastUnwatchedAt, manualEpisodeKeys, remoteWatchedKeys } from "@/lib/manual-watched";
import { resolveMeta } from "@/lib/meta-resource";
import { cloudWriteId } from "@/lib/stremio";
import { noteUnsent, unsentMarksOf, type WaitingTitle } from "@/lib/stremio-unsent-marks";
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

const coordsOf = (key: string) => key.split(":").map(Number);

/** The marks that were made here, those that were taken back with their time. */
function marksOf(id: string): { watched: Set<string>; unwatched: Map<string, number> } {
  const { watched, unwatched } = manualEpisodeKeys(id);
  // The account knows the marks that came from it, and another device can have taken them back.
  for (const key of remoteWatchedKeys(id)) watched.delete(key);
  const times = [...unwatched].map((key) => {
    const [season, episode] = coordsOf(key);
    return [key, lastUnwatchedAt(id, season, episode)] as const;
  });
  return { watched, unwatched: new Map(times) };
}

/** `waited` is the title when marks of it were made before, and `at` when that was. */
export async function sendEpisodeMarks(
  authKey: string,
  meta: Meta,
  cid: string,
  waited: WaitingTitle | null,
  at?: number,
): Promise<boolean> {
  let marks = marksOf(meta.id);
  const videos = await episodesOfRecord(authKey, cid, meta.videos).catch(() => undefined);
  if (!videos?.length) return false;

  // Another tick may have come meanwhile, but also another person with other ticks.
  if (readActiveStremioAuthKey() === authKey) marks = marksOf(meta.id);
  const { watched, unwatched } = marks;
  if (watched.size === 0 && unwatched.size === 0) return true;

  const counts = (key: string) => {
    const there = waited?.elsewhereNow();
    if (!there || unwatched.get(key)! >= there.at) return true;
    // Another device has gone on with the series since, and has watched it up to its place.
    if (there.season === undefined || there.episode === undefined) return false;
    const [season, episode] = coordsOf(key);
    return (season - there.season || episode - there.episode) > 0;
  };
  const result = await setEpisodesWatchedStremio(
    authKey,
    meta,
    cid,
    videos,
    watched,
    new Set(unwatched.keys()),
    { at, counts },
  ).catch(() => false);
  return result !== false;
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

  const waited = unsentMarksOf(id);
  const sent = noteUnsent(meta, cid);
  const there = await sendEpisodeMarks(authKey, meta, cid, waited);
  if (there) sent();
  return there;
}
