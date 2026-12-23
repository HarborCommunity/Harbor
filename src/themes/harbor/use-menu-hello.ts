import { useEffect, useRef, type RefObject } from "react";
import { useSettings } from "@/lib/settings";

const LOOK_EVERY_MS = 250;
const QUIET_MS = 1000;
const STAY_MS = 2500;
/** Longer than the slide: a change of the settings draws the whole app again and would stop it. */
const SAVE_AFTER_MS = 600;
/** What a remote or a gamepad sends comes as `harbor:user-activity`. */
const INPUTS = ["keydown", "pointerdown", "wheel", "harbor:user-activity"];
const LISTEN = { capture: true, passive: true };

/** Nothing lies over the page: not one of nine points spread over the window is outside the shell. */
function pageIsFree(menu: HTMLElement): boolean {
  if (
    document.visibilityState !== "visible" ||
    // A window that is minimised, in the tray or behind others still calls its page visible.
    !document.hasFocus() ||
    document.documentElement.dataset.bigPicture === "true" ||
    menu.getAttribute("aria-hidden") === "true" ||
    getComputedStyle(menu).visibility !== "visible" ||
    document.querySelector("[data-harbor-context-layer],[aria-modal='true']")
  )
    return false;
  const shell = menu.closest("[data-harbor-shell]");
  const { innerWidth: w, innerHeight: h } = window;
  return [40, w / 2, w - 40].every((x) =>
    [40, h / 2, h - 40].every((y) => !!shell?.contains(document.elementFromPoint(x, y))),
  );
}

/**
 * Shows the hidden menu once to somebody who has never seen it: it slides in by itself, stays a
 * moment and goes. Whoever opened it before, or has it pinned, knows it already.
 */
export function useMenuHello(menuRef: RefObject<HTMLElement | null>, hidden: boolean): void {
  const { settings, update } = useSettings();
  const { harborMenuKnown: known, harborMenuPinned: pinned } = settings;
  const save = useRef(update);
  save.current = update;

  useEffect(() => {
    if (known) return;
    if (pinned) {
      save.current({ harborMenuKnown: true });
      return;
    }
    const menu = menuRef.current;
    if (!hidden || !menu) return;

    let quiet = 0;
    let lookedAt = performance.now();
    let stay = 0;
    let saving = 0;
    let unsaved = false;
    const isOut = () => menu.hasAttribute("data-harbor-menu-hello");
    const look = window.setInterval(() => {
      // A look that comes late says that the page is still loading: the slide would only jump.
      const late = performance.now() - lookedAt > LOOK_EVERY_MS + 100;
      lookedAt = performance.now();
      quiet = !late && pageIsFree(menu) ? quiet + LOOK_EVERY_MS : 0;
      if (quiet < QUIET_MS) return;
      window.clearInterval(look);
      menu.setAttribute("data-harbor-menu-hello", "");
      stay = window.setTimeout(finish, STAY_MS);
    }, LOOK_EVERY_MS);
    const stop = () => {
      window.clearInterval(look);
      window.clearTimeout(stay);
      menu.removeAttribute("data-harbor-menu-hello");
      for (const type of INPUTS) window.removeEventListener(type, onInput, LISTEN);
      menu.removeEventListener("transitionstart", onSlide);
    };
    const saveNow = () => {
      unsaved = false;
      save.current({ harborMenuKnown: true });
    };
    const finish = () => {
      stop();
      unsaved = true;
      saving = window.setTimeout(saveNow, SAVE_AFTER_MS);
    };
    const onInput = () => {
      if (isOut()) finish();
      else quiet = 0;
    };
    const onSlide = (e: TransitionEvent) => {
      if (e.target !== menu || e.propertyName !== "transform" || isOut()) return;
      if (getComputedStyle(menu).getPropertyValue("--harbor-menu-shut").trim() === "0") finish();
    };
    for (const type of INPUTS) window.addEventListener(type, onInput, LISTEN);
    menu.addEventListener("transitionstart", onSlide);
    return () => {
      if (isOut()) finish();
      else stop();
      window.clearTimeout(saving);
      if (unsaved) saveNow();
    };
  }, [menuRef, hidden, known, pinned]);
}
