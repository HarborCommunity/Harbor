import { useEffect, useLayoutEffect, type RefObject } from "react";

/** How far the active place is below the scroller's top; null while it is not in the list. */
function activePlaceTop(scroller: HTMLElement): number | null {
  let node = scroller.querySelector<HTMLElement>("[data-active]");
  if (!node) return null;
  let top = 0;
  // While the menu is edited a place sits in a wrapper of its own.
  while (node && node !== scroller) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return top;
}

function placePlate(scroller: HTMLElement, moved: "glide" | "still") {
  const top = activePlaceTop(scroller);
  if (top === null) {
    delete scroller.dataset.plate;
    return;
  }
  const y = `${top}px`;
  if (scroller.dataset.plate && scroller.style.getPropertyValue("--harbor-menu-y") === y) return;
  // Only from one place to another: a plate that appears, or whose list changed size, just stands.
  scroller.dataset.plate = scroller.dataset.plate ? moved : "still";
  scroller.style.setProperty("--harbor-menu-y", y);
}

/**
 * Puts the plate behind the active place: `--harbor-menu-y` and `data-plate` ("glide" or "still")
 * on the scroller. It writes style and sets no state, so the menu does not render for it.
 */
export function useMenuPlate(
  scroller: RefObject<HTMLElement | null>,
  on: boolean,
  key: string,
): void {
  useLayoutEffect(() => {
    if (on && scroller.current) placePlate(scroller.current, "glide");
  }, [scroller, on, key]);

  useEffect(() => {
    const el = scroller.current;
    if (!on || !el) return;
    const observer = new ResizeObserver(() => placePlate(el, "still"));
    observer.observe(el);
    return () => {
      observer.disconnect();
      delete el.dataset.plate;
    };
  }, [scroller, on]);
}
