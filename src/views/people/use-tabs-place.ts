import { type RefObject, useLayoutEffect, useRef } from "react";

/** The tabs come to stand here, right below the search bar that lies over every page. */
const BELOW_SEARCH = 80;

type Choice = { top: number; list: string; people: unknown };

/**
 * Keeps the ranking tabs where they are in the window while a choice changes what is above and
 * below them, or brings them back below the search bar if they were scrolled away. The filters
 * stand at the bottom of the window then, so the next one can be chosen at once.
 *
 * `list` names the ranking that is asked for: with a new one the page changes twice, when the old
 * list goes and when the new one comes.
 */
export function useTabsPlace(
  scrollRef: RefObject<HTMLElement | null>,
  { list, people, loading }: { list: string; people: unknown; loading: boolean },
) {
  const tabsRef = useRef<HTMLDivElement>(null);
  const choice = useRef<Choice | null>(null);

  useLayoutEffect(() => {
    const page = scrollRef.current;
    const tabs = tabsRef.current;
    if (!choice.current || !page || !tabs) return;
    page.scrollTop += tabs.getBoundingClientRect().top - choice.current.top;
    const waits = list !== choice.current.list && (loading || people === choice.current.people);
    if (!waits) choice.current = null;
  });

  return {
    tabsRef,
    /** To be called right before the choice changes the page. */
    hold: () => {
      const top = tabsRef.current?.getBoundingClientRect().top ?? BELOW_SEARCH;
      choice.current = { top: Math.max(top, BELOW_SEARCH), list, people };
    },
    letGo: () => {
      choice.current = null;
    },
  };
}
