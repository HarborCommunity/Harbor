/**
 * The page's side of `src-tauri/src/auto_download_watch.rs`: checks for new episodes while Harbor
 * is closed. Computers only; everywhere else each call does nothing.
 */
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { SHOWN_EVENT } from "@/lib/boot-splash/shown";
import { downloadsSnapshot, subscribeDownloads } from "@/lib/download/downloads-store";
import { isLinuxDesktop, isMacDesktop, isWindowsDesktop } from "@/lib/platform";

export type WatchStatus = { supported: boolean; enabled: boolean; background: boolean };

const OFF: WatchStatus = { supported: false, enabled: false, background: false };

let publishedDue: number | null | undefined;

function onComputer(): boolean {
  return isWindowsDesktop() || isMacDesktop() || isLinuxDesktop();
}

export async function watchStatus(): Promise<WatchStatus> {
  if (!onComputer()) return OFF;
  return invoke<WatchStatus>("auto_download_watch_status").catch(() => OFF);
}

/** True while nobody has opened this Harbor, and on a computer until that is known. */
export function useHiddenRun(): boolean {
  const [hidden, setHidden] = useState(onComputer);
  useEffect(() => {
    if (!onComputer()) return;
    let disposed = false;
    let stop = () => {};
    const shown = () => {
      if (!disposed) setHidden(false);
    };
    void (async () => {
      // First the listener, so a window that is shown while the answer is on its way counts.
      const unlisten = await listen(SHOWN_EVENT, shown).catch(() => null);
      if (disposed) return unlisten?.();
      if (unlisten) stop = unlisten;
      if (!unlisten || !(await watchStatus()).background) shown();
    })();
    return () => {
      disposed = true;
      stop();
    };
  }, []);
  return hidden;
}

export async function setWatchEnabled(enabled: boolean): Promise<void> {
  await invoke("auto_download_watch_set", { enabled });
}

/** `null` when no series is waiting for an episode, so nothing has to stay awake. */
export async function publishWatchDue(dueAt: number | null): Promise<void> {
  if (!onComputer() || dueAt === publishedDue) return;
  publishedDue = dueAt;
  await invoke("auto_download_watch_due", { dueMs: dueAt }).catch(() => {
    publishedDue = undefined;
  });
}

export function downloadsSettled(): Promise<void> {
  return new Promise((resolve) => {
    let stop = () => {};
    const look = () => {
      if (downloadsSnapshot().some((item) => item.status === "downloading")) return;
      stop();
      resolve();
    };
    stop = subscribeDownloads(look);
    look();
  });
}

/** Lets a Harbor that was started unseen close again. The native side ignores it once it is open. */
export async function closeBackgroundRun(): Promise<void> {
  await invoke("auto_download_background_done").catch(() => {});
}
