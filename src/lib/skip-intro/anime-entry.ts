import type { Meta } from "../cinemeta";
import type { PlayEpisode } from "../view";
import { kitsuToMal } from "./aniskip";
import { fetchIntroDbSegments } from "./theintrodb";
import type { SkipSegment } from "./types";

const ENTRY_RX = /^(kitsu|mal|anilist|anidb):(\d+)(?::(\d+))?$/;

/** The anime entry an episode is from and its number there, like "mal:5114:3". A film has no number. */
export function animeEntryOf(
  meta: Pick<Meta, "id" | "type">,
  episode: PlayEpisode | undefined,
): string | null {
  // A special has the number of a regular episode as well.
  if (episode?.season === 0) return null;
  const named = ENTRY_RX.exec(episode?.kitsuStreamId ?? "");
  const entry = named ?? ENTRY_RX.exec(meta.id);
  if (!entry) return null;
  const id = `${entry[1]}:${entry[2]}`;
  if (meta.type === "movie") return id;
  // A later season is mostly an entry of its own, which only the episode can name.
  const number = named ? named[3] : episode?.season === 1 ? episode.episode : null;
  return number ? `${id}:${number}` : null;
}

/** What TheIntroDB has for an entry from `animeEntryOf`. It knows no Kitsu ids. */
export async function fetchAnimeIntroDbSegments(
  entry: string,
  durationSec: number,
): Promise<SkipSegment[]> {
  const [site, id, number] = entry.split(":");
  const malId = site === "kitsu" ? await kitsuToMal(Number(id)) : null;
  return fetchIntroDbSegments(
    malId == null ? `${site}:${id}` : `mal:${malId}`,
    number ? { season: 1, episode: Number(number) } : undefined,
    durationSec,
  );
}
