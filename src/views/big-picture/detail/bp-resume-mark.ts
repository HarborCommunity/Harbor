import type { Meta } from "@/lib/cinemeta";
import { cwProfileScope } from "@/lib/cw-profile";
import { isMovieWatchedLocal } from "@/lib/movie-watched";
import { stremioMovieWatched } from "@/lib/stremio-watched";
import { movieResumeAction, movieResumeFromLibrary } from "@/lib/player/movie-resume";
import type { KitsuEpisode } from "@/lib/providers/kitsu";
import { readResumeEntry } from "@/lib/resume";
import type { Settings } from "@/lib/settings/types";
import { episodeFromVideoId, isAnimeCwItem, type LibraryItem } from "@/lib/stremio";
import type { PlayEpisode } from "@/lib/view";
import { bpPlayEpisode, type BpEpisodeIds } from "../bp-episode-ids";

export type BpResumeMark = { ep?: PlayEpisode; resumed: boolean };

type Video = NonNullable<Meta["videos"]>[number];

export function bpMovieResume(
  meta: Meta | null,
  item: LibraryItem | null | undefined,
  settings: Settings,
) {
  if (meta?.type !== "movie") return null;
  const visible =
    item?.local || item?.external === "nuvio" || !cwProfileScope().private ? item : null;
  const entry = movieResumeFromLibrary(visible, readResumeEntry(meta.id));
  const action =
    !entry && (isMovieWatchedLocal(meta.id) || stremioMovieWatched(visible))
      ? "replay"
      : movieResumeAction(
          entry,
          settings,
          {
            id: meta.id,
            type: meta.type,
            runtime: meta.runtime,
            isAnime: visible?.isAnime,
          },
          visible?.state?.duration,
        );
  const duration = entry?.durationMs || visible?.state?.duration;
  const progress =
    entry?.pct ?? (entry && duration && entry.ms <= duration ? entry.ms / duration : 0);
  return { action, progress: action === "resume" ? progress : 0 };
}

/** Anime is often saved by its number in the whole show, "episode 133", next to a season number. */
function byOverallNumber(
  entry: LibraryItem,
  at: { season: number; episode: number },
  sorted: Video[],
): Video | undefined {
  if (!isAnimeCwItem(entry)) return undefined;
  const video = sorted[at.episode - 1];
  return at.season <= 1 || video?.season === at.season ? video : undefined;
}

export function bpResumeMark(
  meta: Meta | null,
  entry: LibraryItem | null,
  ids: BpEpisodeIds,
): BpResumeMark {
  const vids = (meta?.videos ?? []).filter((v) => (v.season ?? 0) > 0 && (v.episode ?? 0) > 0);
  if (vids.length === 0) return { resumed: false };
  const sorted = [...vids].sort(
    (a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0),
  );

  if (entry) {
    const season = entry.state?.season ?? 0;
    const episode = entry.state?.episode ?? 0;
    const parsed =
      episode > 0 ? { season, episode } : episodeFromVideoId(entry.state?.video_id ?? "");
    if (parsed?.episode) {
      const hit =
        sorted.find(
          (v) => (v.season ?? 0) === parsed.season && (v.episode ?? 0) === parsed.episode,
        ) ?? byOverallNumber(entry, parsed, sorted);
      if (hit) return { ep: bpPlayEpisode(hit, ids), resumed: true };
    }
  }

  return { ep: bpPlayEpisode(sorted[0], ids), resumed: false };
}

/** The episode this title was last left on, or the next unwatched one once that is finished. */
export function savedAnimeEpisode(
  entry: LibraryItem | null,
  episodes: KitsuEpisode[],
  isWatched: (ep: KitsuEpisode) => boolean,
): KitsuEpisode | null {
  const number = entry?.state?.episode || episodeFromVideoId(entry?.state?.video_id ?? "")?.episode;
  if (!entry || !number) return null;
  const videoId = entry.state?.video_id;
  let at = episodes.findIndex((ep) => !!videoId && ep.streamId === videoId);
  if (at < 0) at = episodes.findIndex((ep) => ep.sourceMetaId == null && ep.number === number);
  if (at < 0) return null;
  return episodes.slice(at).find((ep) => !isWatched(ep)) ?? null;
}

/** The episode that a link names, when the title has it. */
export function bpLinkedEpisode(
  meta: Meta | null,
  videoId: string | undefined,
  ids: BpEpisodeIds,
): PlayEpisode | undefined {
  if (!videoId) return undefined;
  const at = episodeFromVideoId(videoId);
  const videos = meta?.videos ?? [];
  const video =
    videos.find((v) => v.id === videoId) ??
    videos.find((v) => !!at && v.season === at.season && v.episode === at.episode);
  return video && bpPlayEpisode(video, ids);
}
