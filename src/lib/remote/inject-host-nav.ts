import { dispatchTvNav } from "@/lib/keyboard-navigation";
import { flushSync } from "react-dom";
import type { RemoteNavKey } from "./protocol";

/** Minimum interval between executed held-repeat steps so Wi-Fi bursts never stack. */
export const HOST_NAV_REPEAT_MIN_MS = 95;

let lastNavDir: RemoteNavKey | null = null;
let lastNavAt = -Infinity;

function isDirectionalKey(key: RemoteNavKey): boolean {
  return key === "up" || key === "down" || key === "left" || key === "right";
}

function nowMs(): number {
  return Date.now();
}

export function pressBigPictureKey(code: string, repeat = false): void {
  const target = document.activeElement ?? window;
  const init = { key: code, code, bubbles: true, cancelable: true };
  target.dispatchEvent(new KeyboardEvent("keydown", { ...init, repeat }));
  target.dispatchEvent(new KeyboardEvent("keyup", init));
}

/** Reveal the player before measuring its controls for directional navigation. */
export function injectHostNav(key: RemoteNavKey, repeat = false): void {
  if (typeof window === "undefined") return;
  if (isDirectionalKey(key)) {
    const now = nowMs();
    const elapsed = now - lastNavAt;
    if (repeat && lastNavDir === key && elapsed >= 0 && elapsed < HOST_NAV_REPEAT_MIN_MS) {
      return;
    }
    lastNavDir = key;
    lastNavAt = now;
  } else {
    lastNavDir = null;
    lastNavAt = -Infinity;
  }
  const html = document.documentElement;
  if (html.hasAttribute("data-player-chrome-mounted")) {
    const hidden = !html.hasAttribute("data-player-chrome-visible");
    const wake = () => window.dispatchEvent(new Event("harbor:controller-activity"));
    if (hidden) flushSync(wake);
    else wake();
    // Never click a stale, invisible transport button on the first press.
    if (
      hidden &&
      key === "select" &&
      document.querySelector('[data-harbor-player]:not([data-docked="true"]):not([inert])') &&
      !document.activeElement?.closest(
        "[data-player-autosync], [role=dialog], [data-tv-focus-scope]",
      )
    )
      return;
  }
  dispatchTvNav(key, repeat, "phone");
}
