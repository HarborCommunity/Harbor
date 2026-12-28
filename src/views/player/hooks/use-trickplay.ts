import { useEffect } from "react";
import { isBundledEngineUrl } from "@/lib/stremio-server";
import {
  setTrickplayState,
  trickplaySetUrl,
  trickplaySpawnEager,
  trickplayStop,
} from "@/lib/trickplay";

export function useTrickplay({
  url,
  headers,
  enabled,
  isLive,
}: {
  url: string;
  headers?: Record<string, string>;
  enabled: boolean;
  isLive?: boolean;
}) {
  // Preview frames are made only when the user asks for one (seek bar hover or
  // the jump grid). Background warm-up keeps a second decoder busy while a
  // remote stream plays, which causes periodic CPU spikes.
  useEffect(() => {
    if (!enabled || !url) {
      setTrickplayState({ active: false, bufferedOnly: false });
      return;
    }
    const isTorrent = isBundledEngineUrl(url);
    setTrickplayState({ active: true, bufferedOnly: isTorrent });
    let alive = true;
    void trickplaySetUrl(url, headers).then(() => {
      if (!alive) return;
      if (!isLive) void trickplaySpawnEager();
    });
    return () => {
      alive = false;
      setTrickplayState({ active: false, bufferedOnly: false });
      void trickplayStop();
    };
  }, [url, enabled, isLive]);
}
