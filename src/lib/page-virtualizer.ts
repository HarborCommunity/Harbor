import { useLayoutEffect } from "react";
import { useVirtualizer, type ReactVirtualizerOptions } from "@tanstack/react-virtual";

type Options<TScroll extends Element, TItem extends Element> = Omit<
  ReactVirtualizerOptions<TScroll, TItem>,
  "observeElementRect" | "observeElementOffset" | "scrollToFn"
>;

/**
 * useVirtualizer for a list inside a page that scrolls as a whole. Taking hold of its scroller, the
 * virtualizer scrolls it to where it believes the list stands, and a new list believes in 0. By then
 * Back has already put the page where it was left, so the list takes over the page's place first.
 */
export function usePageVirtualizer<TScroll extends Element, TItem extends Element>(
  options: Options<TScroll, TItem>,
) {
  "use no memo";
  // Before useVirtualizer, because it takes hold in a layout effect of its own.
  useLayoutEffect(() => {
    if (options.enabled === false) return;
    const page = options.getScrollElement();
    if (page && page !== virtualizer.scrollElement) virtualizer.scrollOffset = page.scrollTop;
  });
  const virtualizer = useVirtualizer<TScroll, TItem>(options);
  return virtualizer;
}
