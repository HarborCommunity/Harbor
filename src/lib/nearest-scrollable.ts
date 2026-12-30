export function nearestScrollable(node: EventTarget | null): HTMLElement | null {
  let el = node instanceof Element ? node : null;
  while (el) {
    const oy = getComputedStyle(el).overflowY;
    if (
      el instanceof HTMLElement &&
      (oy === "auto" || oy === "scroll") &&
      el.scrollHeight > el.clientHeight + 4
    )
      return el;
    el = el.parentElement;
  }
  return null;
}
