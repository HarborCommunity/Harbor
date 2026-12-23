import { useEffect, useRef, type RefObject } from "react";
import { markStreamDead, STUB_TTL_MS } from "@/lib/dead-streams";
import type { PlayerSnapshot } from "@/lib/player/bridge";
import { getPlaybackPosition } from "@/lib/player/playback-clock";
import { hasPlaybackStartedForStallCheck, stallWaitMs } from "@/lib/player/stall-wait";
import type { PickerOptions, PlayEpisode, PlayerSrc } from "@/lib/view";
import { MAX_AUTORETRY_ATTEMPTS } from "../player-utils";

/** Opens the next source when one that autoplay picked fails, or stalls, before it ever played. */
export function useNextSource(params: {
  src: PlayerSrc;
  snap: PlayerSnapshot;
  snapRef: RefObject<PlayerSnapshot>;
  inRoom: boolean;
  nextOnStall: boolean;
  stallWaitSec: number | undefined;
  exitPlayback: () => void;
  openPicker: (meta: PlayerSrc["meta"], episode?: PlayEpisode, opts?: PickerOptions) => void;
}) {
  const { src, snap, snapRef, inRoom, nextOnStall, stallWaitSec, exitPlayback, openPicker } =
    params;
  const advancedRef = useRef(false);
  const startedRef = useRef(false);
  useEffect(() => {
    advancedRef.current = false;
    startedRef.current = false;
  }, [src.url]);
  const hasStarted = (s: PlayerSnapshot) =>
    hasPlaybackStartedForStallCheck({
      status: s.status,
      positionSec: getPlaybackPosition(),
      videoWidth: s.videoWidth,
      videoHeight: s.videoHeight,
    });
  if (hasStarted(snap)) startedRef.current = true;

  const srcRef = useRef(src);
  srcRef.current = src;
  const advance = () => {
    const s = srcRef.current;
    // The last one stays: useAutoRetry goes on with it and then says that nothing started.
    if ((s.attempt ?? 0) >= MAX_AUTORETRY_ATTEMPTS) return;
    advancedRef.current = true;
    if (s.streamRef) {
      // The list knows a source without a torrent by its own address, not by the one that plays.
      const source = { ...s.streamRef, url: s.historyUrl ?? s.url };
      markStreamDead(source, "load-failed", STUB_TTL_MS);
    }
    exitPlayback();
    openPicker(s.meta, s.episode, {
      autoPlay: true,
      attempt: (s.attempt ?? 0) + 1,
      resume: s.resume,
      queueItemId: s.queueItemId,
    });
  };

  useEffect(() => {
    if (snap.status !== "error" || advancedRef.current) return;
    if (!src.autoFired || startedRef.current || src.isLive || inRoom) return;
    advance();
  }, [snap.status, src, inRoom, exitPlayback, openPicker]);

  // Opt-in: advance to the next stream if this pick hasn't started playing within
  // 10s (dead addon / stalled source). First-load only — a hard error is already
  // handled above, and mid-playback buffering is left untouched.
  useEffect(() => {
    if (!nextOnStall || !src.autoFired || src.isLive || inRoom) return;
    const timer = window.setTimeout(() => {
      if (advancedRef.current || startedRef.current || hasStarted(snapRef.current)) return;
      advance();
    }, stallWaitMs(stallWaitSec));
    return () => window.clearTimeout(timer);
  }, [
    src.url,
    src.isLive,
    src.autoFired,
    nextOnStall,
    stallWaitSec,
    inRoom,
    exitPlayback,
    openPicker,
  ]);
}
