import { useEffect, type Dispatch, type SetStateAction } from "react";
import { errorText } from "@/components/music/music-connections/connection-row";
import { useEffectiveTrack } from "@/lib/music/use-track-metadata";
import type { MusicDetailState } from "./music-detail";
import { loadDetailRows } from "./music-detail-data";

// Keep completed rows in the navigation history, but invalidate them when the song's credit changes.
export function useTrackDetailRows(
  detail: MusicDetailState | null,
  setDetail: Dispatch<SetStateAction<MusicDetailState | null>>,
) {
  const item = detail?.item.kind === "track" ? detail.item : null;
  const display = useEffectiveTrack(item);
  const key =
    display &&
    JSON.stringify([display.connectorId, display.id, display.title, display.artist, display.album]);
  const pending = !!key && (detail?.rowsLoading || detail?.rowsKey !== key);
  useEffect(() => {
    if (!pending || !item || !display || !key) return;
    let active = true;
    const update = (patch: Partial<MusicDetailState>) =>
      setDetail((current) =>
        current?.item === item ? { ...current, ...patch, rowsKey: key } : current,
      );
    update({ rows: [], rowsLoading: true, rowsError: "" });
    void loadDetailRows(display).then(
      (result) => {
        if (active) update({ ...result, rowsLoading: false });
      },
      (cause) => {
        if (active) update({ rowsError: errorText(cause), rowsLoading: false });
      },
    );
    return () => {
      active = false;
    };
  }, [item, key, pending, setDetail]);
}
