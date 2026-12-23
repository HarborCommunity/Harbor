import type { CSSProperties } from "react";

/**
 * The sizes under the poster of a Harbor card, in px (the title's at a card title scale of 1).
 * The cards draw with them. The placeholder rules in harbor.css reserve the same room and have to
 * repeat the numbers; tests/theme-harbor-card-caption.test.ts fails when the two differ.
 */
export const CARD_CAPTION = {
  /** Above a poster card's title, on top of the 10 px gap every poster card and placeholder has. */
  top: 2,
  titleSize: 13.5,
  titleLineHeight: 1.35,
  /** The most a title takes: the cards clamp it with the matching line-clamp class. */
  titleLines: 2,
  factsGap: 6,
  factsSize: 12,
  factsLineHeight: 1.375,
} as const;

/** The number card: its poster's share of the card's width, and the space above its title. */
export const NUMBER_CARD = { posterShare: 0.66, captionGap: 12 } as const;

export function captionTitleStyle(titleScale: number): CSSProperties {
  return {
    fontSize: `${CARD_CAPTION.titleSize * titleScale}px`,
    lineHeight: CARD_CAPTION.titleLineHeight,
  };
}

export const FACTS_LINE_STYLE: CSSProperties = {
  marginTop: CARD_CAPTION.factsGap,
  fontSize: CARD_CAPTION.factsSize,
  lineHeight: CARD_CAPTION.factsLineHeight,
};

/** Friends' faces at the end of the facts line: no taller than its text. */
export const FRIENDS_IN_FACTS = {
  face: 16,
  height: CARD_CAPTION.factsSize * CARD_CAPTION.factsLineHeight,
} as const;

/** The same faces under a title that has no facts: they bring the line's gap themselves. */
export const FRIENDS_ALONE = { ...FRIENDS_IN_FACTS, marginTop: CARD_CAPTION.factsGap } as const;
