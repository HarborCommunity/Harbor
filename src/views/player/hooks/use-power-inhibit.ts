import { useEffect } from "react";
import { keepAwake } from "@/lib/keep-awake";
import type { PlayerSnapshot } from "@/lib/player/bridge";

export function usePowerInhibit(snap: PlayerSnapshot) {
  const playing = snap.status === "playing";
  useEffect(() => (playing ? keepAwake() : undefined), [playing]);
}
