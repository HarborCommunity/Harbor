import { useEffectiveTrack } from "./use-track-metadata";
import { playbackCredit } from "./track-metadata";
import { useEffect, useState } from "react";
import type { MusicTrack } from "./types";
import { loadRecordingProfile, type RecordingProfile } from "./recording-profile";

export function useRecordingProfile(track: MusicTrack | null | undefined, active = true) {
  const original = track;
  track = useEffectiveTrack(track);
  const key = track
    ? JSON.stringify([track.connectorId, track.id, track.artist, track.title, track.album])
    : "";
  const [result, setResult] = useState<{ key: string; profile: RecordingProfile | null } | null>(
    null,
  );
  useEffect(() => {
    if (!active || !track) return;
    const controller = new AbortController();
    void loadRecordingProfile(track, controller.signal)
      .then((profile) => {
        if (!controller.signal.aborted) setResult({ key, profile });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ key, profile: null });
      });
    return () => controller.abort();
  }, [key, active]);
  const profile = result?.key === key ? result.profile : null;
  // The catalog describes this recording; it never replaces the playing provider identity.
  const edited = original && playbackCredit(original).edit;
  const corrected = track !== original || edited;
  const display =
    track && profile
      ? {
          ...track,
          title: corrected ? track.title : profile.catalogTrack.title,
          artist: corrected ? track.artist : profile.catalogTrack.artist,
          album: edited ? track.album : (corrected && track.album) || profile.album.title,
          artwork: profile.album.artwork || profile.catalogTrack.artwork || track.artwork,
        }
      : track;
  return { profile, display };
}
