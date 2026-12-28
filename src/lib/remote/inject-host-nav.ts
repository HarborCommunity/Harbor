import { dispatchTvNav, tvHover } from "@/lib/keyboard-navigation";
import type { RemoteNavKey } from "./protocol";

export function pressBigPictureKey(code: string, repeat = false): void {
  const target = document.activeElement ?? window;
  for (const type of ["keydown", "keyup"]) {
    target.dispatchEvent(
      new KeyboardEvent(type, {
        key: code,
        code,
        bubbles: true,
        cancelable: true,
        repeat: repeat && type === "keydown",
      }),
    );
  }
}

/** Phone touchpad and controller → host library focus (select/back are imperative; arrows reuse key nav). */
export function injectHostNav(key: RemoteNavKey | "home", repeat = false): void {
  if (typeof window === "undefined") return;
  // Big Picture owns its own focus stack, including modal dismissal.
  if (document.querySelector('[data-bp-root]:not([aria-hidden="true"])')) {
    const code = {
      up: "ArrowUp",
      down: "ArrowDown",
      left: "ArrowLeft",
      right: "ArrowRight",
      select: "Enter",
      back: "Escape",
      home: "Home",
    }[key];
    // Or a controller's A would press what the cursor of its right stick was on, not the highlight.
    tvHover(null);
    pressBigPictureKey(code, repeat);
    return;
  }
  dispatchTvNav(key, repeat);
}
