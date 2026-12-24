import type { MenuAnchor } from "@/components/anchored-menu";

/** Where the menu opens without an element: under the upper corner at the end of the line. */
const UPPER_END: MenuAnchor = {
  getBoundingClientRect: () => {
    const x = document.documentElement.dir === "rtl" ? 18 : window.innerWidth - 18;
    return { left: x, right: x, top: 0, bottom: 78, width: 0 };
  },
};

const listeners = new Set<(anchor: MenuAnchor) => void>();

export function openAccountMenu(anchor: MenuAnchor = UPPER_END): void {
  for (const l of listeners) l(anchor);
}

export function subscribeAccountMenuOpen(cb: (anchor: MenuAnchor) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function anchorFromElement(el: unknown): MenuAnchor {
  if (!el || typeof (el as Element).getBoundingClientRect !== "function") return UPPER_END;
  const { width, height } = (el as Element).getBoundingClientRect();
  return width === 0 && height === 0 ? UPPER_END : (el as Element);
}
