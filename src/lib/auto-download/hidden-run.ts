/**
 * Whether this Harbor was started unseen to look for new episodes. The page asks before it draws
 * anything, so what must not be seen or heard never starts. Once the window is shown, it is a
 * normal Harbor.
 */
import { useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { SHOWN_EVENT } from "@/lib/boot-splash/shown";
import { watchStatus } from "./watch";

let hidden = false;
const listeners = new Set<() => void>();

function set(next: boolean): void {
  if (hidden === next) return;
  hidden = next;
  listeners.forEach((listener) => listener());
}

export async function readHiddenRun(): Promise<void> {
  if (!(await watchStatus()).background) return;
  let shown = false;
  // First the listener, then the question again: the window may be shown in between.
  const listening = await listen(SHOWN_EVENT, () => {
    shown = true;
    set(false);
  }).catch(() => null);
  if (!listening || shown || !(await watchStatus()).background || shown) return;
  set(true);
}

export const hiddenRun = () => hidden;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHiddenRun(): boolean {
  return useSyncExternalStore(subscribe, hiddenRun, hiddenRun);
}
