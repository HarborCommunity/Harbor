import { effectiveTrack, subscribeTrackMetadata } from "./track-metadata";
import { setMusicPresence } from "@/lib/discord/presence";
import { getMusicState, subscribeMusic } from "./player";
import { musicAlbumPath, musicArtistPath, musicBounceUrl, musicTrackPath } from "./deep-link";
import { shouldPublishMusicPresence } from "./presence-gate";
import type { MusicPlayerState, MusicTrack } from "./types";

const SEEK_TOLERANCE_SEC = 5;

let lastIdentity = "";
let lastPhase = "";
let lastAnchor = 0;
let startedThisSession = false;

function identityOf(track: MusicTrack): string {
  return JSON.stringify([track.connectorId, track.id, track.title, track.artist, track.album]);
}

function artworkOf(track: MusicTrack): string | undefined {
  const art = track.artwork?.trim();
  return art && art.startsWith("https://") && art.length <= 256 ? art : undefined;
}

function reset(): void {
  lastIdentity = "";
  lastPhase = "";
  lastAnchor = 0;
  startedThisSession = false;
}

function publish(state: MusicPlayerState): void {
  if (state.phase === "playing") startedThisSession = true;
  const track = state.current && effectiveTrack(state.current);
  if (!track || state.phase === "idle" || state.phase === "error") {
    if (lastIdentity === "") return;
    reset();
    setMusicPresence(null);
    return;
  }
  if (!shouldPublishMusicPresence(state, startedThisSession)) return;
  const identity = identityOf(track);
  const playing = state.phase === "playing";
  const anchor = Math.floor(Date.now() / 1000 - state.currentTime);
  const drifted = playing && Math.abs(anchor - lastAnchor) > SEEK_TOLERANCE_SEC;
  if (identity === lastIdentity && state.phase === lastPhase && !drifted) return;
  lastIdentity = identity;
  lastPhase = state.phase;
  lastAnchor = anchor;
  const album = track.album?.trim() || undefined;
  const trackUrl = musicBounceUrl(musicTrackPath(track.artist, track.title));
  const artistUrl = musicBounceUrl(musicArtistPath(track.artist));
  const albumUrl = album ? musicBounceUrl(musicAlbumPath(track.artist, album)) : "";
  setMusicPresence({
    title: track.title,
    artist: track.artist,
    album,
    artwork: artworkOf(track),
    paused: !playing,
    positionSec: Math.max(0, state.currentTime),
    durationSec: state.duration > 0 ? state.duration : track.durationSeconds,
    trackUrl: trackUrl || undefined,
    artistUrl: artistUrl || undefined,
    albumUrl: albumUrl || undefined,
  });
}

export function startMusicPresence(): () => void {
  const refresh = () => publish(getMusicState());
  const stop = subscribeMusic(refresh);
  const stopMetadata = subscribeTrackMetadata(refresh);
  publish(getMusicState());
  return () => {
    stopMetadata();
    stop();
    reset();
    setMusicPresence(null);
  };
}
