import { useEffect } from "react";
import { takingTurns } from "@/lib/in-turn";

// Harbor has one window, and giving it back must not overtake shrinking it.
const inTurn = takingTurns();
/** What gives the window back, from the moment a small one is asked for. */
let wayBack: "window_pip_exit" | "pip_window_exit" | null = null;

async function ask(command: string): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke(command);
}

/** Whether a film plays small: in Harbor's window, or in one of its own. */
export function playsSmall(): boolean {
  return wayBack !== null;
}

/** Whether Harbor itself is small. It stays so from one episode to the next, which has a new player. */
export function isHarborSmall(): boolean {
  return wayBack === "window_pip_exit";
}

export async function playSmall(inItsOwnWindow: boolean): Promise<void> {
  wayBack = inItsOwnWindow ? "pip_window_exit" : "window_pip_exit";
  try {
    await inTurn(async () => {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      await ask(inItsOwnWindow ? "pip_window_enter" : "window_pip_enter");
    });
  } catch (error) {
    wayBack = null;
    throw error;
  }
}

export async function giveWindowBack(): Promise<void> {
  const command = wayBack;
  wayBack = null;
  if (command) await inTurn(() => ask(command));
}

/** The film's own window was closed there. */
export function ownWindowIsGone(): void {
  wayBack = null;
}

/** Makes a small Harbor whole again while it shows something that needs the room. */
export function useWholeWindow(isNeeded: boolean): void {
  useEffect(() => {
    if (isNeeded && isHarborSmall()) void giveWindowBack().catch(() => {});
  }, [isNeeded]);
}
