import type { PlayerSrc } from "@/lib/view";
import { CW_FINISHED_RATIO, stoppedAt, type LibraryItem } from "@/lib/stremio";
import { cachedMovieCreditsSec } from "@/lib/skip-intro/skipdb";
import { configuredWatchedThreshold, isAnimePlayback } from "@/lib/watched-threshold";
import type { PlayerSnapshot } from "./bridge";
import { PLAYBACK_FINISH_RATIO } from "./playback-end";

// Keep a movie resumable for as long as Continue Watching does.
export const MOVIE_FINISH_RATIO = CW_FINISHED_RATIO;

/** Keep the jump away from both ends, including when loading a different cut. */
export function canRecoverMoviePosition(positionSec: number, durationSec: number): boolean {
  return positionSec >= 30 && durationSec - positionSec >= 30;
}

type MoviePosition = {
  ms: number;
  pct?: number;
  durationMs?: number;
  creditsMs?: number;
  recoverMs?: number;
};
type TimedPosition = MoviePosition & { t: number; source?: LibraryItem["external"] };

/** Use a named final chapter or a provider outro that runs to the end of this cut. */
function movieCreditsMs(
  id: string,
  snap: Pick<PlayerSnapshot, "durationSec" | "chapters">,
): number | undefined {
  const last = snap.chapters?.[snap.chapters.length - 1];
  const start =
    last && /^(?:(?:end|closing|final)\s+)?credits?$/i.test(last.title.trim())
      ? last.startSec
      : cachedMovieCreditsSec(id, snap.durationSec);
  if (start != null && start >= snap.durationSec * 0.8 && start < snap.durationSec)
    return start * 1000;
}

export function defaultFinishRatio(
  src: Pick<PlayerSrc, "meta" | "episode">,
  snap?: Pick<PlayerSnapshot, "durationSec" | "chapters">,
): number {
  if (src.episode || src.meta.type !== "movie") return PLAYBACK_FINISH_RATIO;
  const credits = snap && movieCreditsMs(src.meta.id, snap);
  return snap && credits ? credits / (snap.durationSec * 1000) : MOVIE_FINISH_RATIO;
}

export function movieTiming(src: Pick<PlayerSrc, "meta" | "episode">, snap: PlayerSnapshot) {
  if (src.episode || src.meta.type !== "movie" || !(snap.durationSec > 0)) return;
  return { durationMs: snap.durationSec * 1000, creditsMs: movieCreditsMs(src.meta.id, snap) };
}

/** Cinemeta and add-ons supply minutes, or a string such as "1h 42min". */
export function movieRuntimeMs(runtime?: string | number): number {
  const raw = String(runtime ?? "").trim();
  const clock = /^(?:(\d+):)?(\d+):([0-5]\d)$/.exec(raw);
  if (clock)
    return ((Number(clock[1] ?? 0) * 60 + Number(clock[2])) * 60 + Number(clock[3])) * 1000;
  const parts =
    /^(?:(\d+)\s*h(?:ours?|rs?)?\s*)?(?:(\d+(?:\.\d+)?)\s*(?:m(?:in(?:ute)?s?)?)?)?$/i.exec(raw);
  return parts ? (Number(parts[1] ?? 0) * 60 + Number(parts[2] ?? 0)) * 60_000 : 0;
}

/** Use the time watched, not a later edit to the library. An equal-time import may
 * fill in a missing duration, but it must never replace a rewatch or a tracker. */
export function movieResumeFromLibrary(
  item: LibraryItem | null | undefined,
  local: TimedPosition | null,
): TimedPosition | null {
  const state = item?.state;
  if (!state) return local;
  const ms = state.timeOffset;
  const reset = ms === 0 && (state.flaggedWatched ?? 0) > 0;
  if (!Number.isFinite(ms) || (!reset && !(ms > 0))) return local;
  const at = stoppedAt(item);
  const durationMs =
    Number.isFinite(state.duration) && state.duration > 0 ? state.duration : undefined;
  if (local) {
    // Older Home and Details imports used the library edit time, even when a
    // more specific lastWatched time was available.
    if (
      durationMs &&
      local.ms === ms &&
      !local.durationMs &&
      local.pct == null &&
      !local.source &&
      (at === local.t ||
        (typeof item._mtime === "number" ? item._mtime : Date.parse(item._mtime)) === local.t)
    )
      return { ...local, durationMs };
    if (Number.isFinite(at)) {
      if (at <= local.t) return local;
    } else if (
      local.pct === 1 ||
      ms <= (local.pct != null && durationMs ? local.pct * durationMs : local.ms) ||
      reset
    ) {
      return local;
    }
  }
  const entry = { ms, t: Number.isFinite(at) ? at : 1, durationMs };
  if (reset) return { ...entry, pct: 1, recoverMs: state.timeWatched };
  if (local?.creditsMs && durationMs === local.durationMs)
    return { ...entry, creditsMs: local.creditsMs };
  return entry;
}

export function movieFinished(
  entry: MoviePosition,
  runtimeMs: number,
  finishRatio?: number,
): boolean {
  const duration = entry.durationMs || runtimeMs;
  if (finishRatio == null && entry.creditsMs) return entry.ms >= entry.creditsMs;
  const progress = entry.pct ?? (duration > 0 ? entry.ms / duration : 0);
  return progress >= (finishRatio ?? MOVIE_FINISH_RATIO);
}

export function movieResumeAction(
  entry: MoviePosition | null,
  settings: {
    resumePlayback: boolean;
    animeWatchedThreshold?: number | null;
    nonAnimeWatchedThreshold?: number | null;
  },
  meta: { id: string; type: string; runtime?: string | number; isAnime?: boolean },
): "play" | "resume" | "replay" {
  if (!entry) return "play";
  const threshold = configuredWatchedThreshold(
    {
      animeWatchedThreshold: settings.animeWatchedThreshold ?? null,
      nonAnimeWatchedThreshold: settings.nonAnimeWatchedThreshold ?? null,
    },
    isAnimePlayback({ meta, isAnime: meta.isAnime }),
  );
  if (
    movieFinished(
      entry,
      movieRuntimeMs(meta.runtime),
      threshold == null ? undefined : threshold / 100,
    )
  )
    return "replay";
  return settings.resumePlayback && entry.ms > 5_000 ? "resume" : "play";
}
