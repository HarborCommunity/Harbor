/**
 * The page's side of `src-tauri/src/auto_download_watch.rs`: checks for new episodes while Harbor
 * is closed. Computers only; everywhere else each call does nothing.
 */
import { invoke } from "@tauri-apps/api/core";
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

/** The native side ends a hidden Harbor whose page stops saying this. */
export async function reportAlive(): Promise<void> {
  await invoke("auto_download_background_alive").catch(() => {});
}

/** Lets a Harbor that was started unseen close again. The native side ignores it once it is open. */
export async function closeBackgroundRun(): Promise<void> {
  await invoke("auto_download_background_done").catch(() => {});
}
