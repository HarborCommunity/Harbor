import type { Meta } from "../cinemeta";
import { kitsuToAnidb } from "../providers/anime-mapping";
import type { PlayEpisode } from "../view";
import { fetchAniSkipSegments, kitsuToMal } from "./aniskip";
import { fetchIntroDbSegments } from "./theintrodb";
import type { SkipSegment } from "./types";

const ENTRY_RX = /^(kitsu|mal|anilist|anidb):(\d+)(?::(\d+))?$/;

/** The anime entry an episode is from and its number there, like "mal:5114:3". A film may have no number. */
export function animeEntryOf(
  meta: Pick<Meta, "id" | "type">,
  episode: PlayEpisode | undefined,
): string | null {
  const named =
    ENTRY_RX.exec(episode?.kitsuStreamId ?? "") ?? ENTRY_RX.exec(episode?.videoId ?? "");
  const entry = named ?? ENTRY_RX.exec(meta.id);
  if (!entry) return null;
  const id = `${entry[1]}:${entry[2]}`;
  if (named?.[3]) return `${id}:${named[3]}`;
  // Specials count from 1 again and a later season is mostly an entry of its own.
  if (episode?.season === 1 && !((episode.imdbSeason ?? 1) > 1)) return `${id}:${episode.episode}`;
  return !episode || meta.type === "movie" ? id : null;
}

/** Whether AniSkip can be asked for an entry: it only knows the ids of MyAnimeList. */
export const isAniSkipEntry = (entry: string | null): entry is string =>
  /^(kitsu|mal):\d+:\d+$/.test(entry ?? "");

type Asks = { durationSec: number; isOver?: () => boolean };

export async function fetchAnimeAniSkipSegments(
  entry: string,
  { durationSec, isOver }: Asks,
): Promise<SkipSegment[]> {
  const [site, id, number] = entry.split(":");
  const malId = site === "kitsu" ? await kitsuToMal(Number(id)) : Number(id);
  if (malId == null || isOver?.()) return [];
  return fetchAniSkipSegments(malId, Number(number), durationSec);
}

/** TheIntroDB knows no Kitsu ids. */
async function introDbIdOf(entry: string): Promise<string | null> {
  const [site, id] = entry.split(":");
  if (site !== "kitsu") return `${site}:${id}`;
  const malId = await kitsuToMal(Number(id));
  if (malId != null) return `mal:${malId}`;
  const anidbId = await kitsuToAnidb(Number(id)).catch(() => null);
  return anidbId == null ? null : `anidb:${anidbId}`;
}

export async function fetchAnimeIntroDbSegments(
  entry: string,
  { durationSec, isOver }: Asks,
): Promise<SkipSegment[]> {
  const id = await introDbIdOf(entry);
  if (id == null || isOver?.()) return [];
  const number = Number(entry.split(":")[2] ?? 0);
  const ask = (episode?: { season: number; episode: number }) =>
    fetchIntroDbSegments(id, episode, durationSec);
  if (!number) return ask();
  const found = await ask({ season: 1, episode: number });
  // A film can be listed as its only episode. TheIntroDB finds it only without a number.
  return number > 1 || found.length > 0 || isOver?.() ? found : ask();
}
