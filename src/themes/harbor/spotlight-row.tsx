import type { ReactElement } from "react";
import type { Meta } from "@/lib/cinemeta";
import { useSettings } from "@/lib/settings";
import { HarborSpotlightCard } from "./harbor-spotlight-card";
import { harborRowShape } from "./row-shape";
import { useHarborRows } from "./use-harbor-rows";

// One object for every render, so the memoised spotlight card is not redrawn for nothing.
const SPAN_3 = { gridColumn: "span 3" } as const;

/**
 * Whether this row opens with one large title. Off with the poster dock: the dock maps the
 * pointer to cards by index and cannot place a card three columns wide.
 */
export function useHarborSpotlight(row: { personal?: boolean; featured?: boolean }): boolean {
  const { settings } = useSettings();
  const harborRows = useHarborRows();
  return harborRows && !settings.posterDockMagnification && harborRowShape(row) === "spotlight";
}

/**
 * A row's children with its first title shown large when `on`. The other titles keep the card,
 * key and index they have without it; off, the children are exactly `metas.map(card)`.
 */
export function withSpotlight(
  on: boolean,
  metas: readonly Meta[],
  card: (meta: Meta, index: number) => ReactElement,
): ReactElement[] {
  if (!on || metas.length === 0) return metas.map(card);
  const [first, ...rest] = metas;
  return [
    <HarborSpotlightCard key={`spotlight:${first.id}`} meta={first} style={SPAN_3} />,
    ...rest.map((meta, i) => card(meta, i + 1)),
  ];
}
