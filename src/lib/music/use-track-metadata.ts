import { useMemo, useSyncExternalStore } from "react";
import { useWhoIsThere } from "@/lib/who-is-there";
import { effectiveTrack, metadataRevision, subscribeTrackMetadata } from "./track-metadata";
import type { MusicTrack } from "./types";

export function useMetadataRevision() {
  const person = useWhoIsThere();
  const revision = useSyncExternalStore(subscribeTrackMetadata, metadataRevision, metadataRevision);
  return JSON.stringify([person, revision]);
}

export function useEffectiveTrack<T extends MusicTrack | null | undefined>(track: T): T {
  const revision = useMetadataRevision();
  return useMemo(() => (track == null ? track : effectiveTrack(track)), [track, revision]);
}
