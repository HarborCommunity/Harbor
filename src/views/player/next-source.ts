import { markStreamDead, STUB_TTL_MS } from "@/lib/dead-streams";
import type { PickerOptions, PlayEpisode, PlayerSrc } from "@/lib/view";

type OpenPicker = (meta: PlayerSrc["meta"], episode?: PlayEpisode, opts?: PickerOptions) => void;

/** Keeps autoplay away from a source that failed. */
export function markSourceDead(src: PlayerSrc): void {
  if (!src.streamRef) return;
  // The list knows a source without a torrent by its own address, not by the one that plays.
  const source = { ...src.streamRef, url: src.historyUrl ?? src.url };
  markStreamDead(source, "load-failed", STUB_TTL_MS);
}

/** Leaves the player and lets the list pick the source after this one. */
export function openNextSource(
  src: PlayerSrc,
  exitPlayback: () => void,
  openPicker: OpenPicker,
  startPositionMs = src.startPositionMs,
): void {
  exitPlayback();
  openPicker(src.meta, src.episode, {
    autoPlay: true,
    attempt: (src.attempt ?? 0) + 1,
    resume: src.resume,
    queueItemId: src.queueItemId,
    startPositionMs,
  });
}
