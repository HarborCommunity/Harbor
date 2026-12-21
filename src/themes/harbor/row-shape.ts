import { getThemeById } from "@/lib/theme";

export type HarborRowShape = "shelf" | "chart" | "spotlight";

/**
 * The caller knows the row: personal picks and featured rows (Anime's Trending) open with one
 * large title, ranked lists show places, the rest are shelves.
 */
export function harborRowShape(row: {
  ranked?: boolean;
  personal?: boolean;
  featured?: boolean;
}): HarborRowShape {
  if (row.personal || row.featured) return "spotlight";
  if (row.ranked) return "chart";
  return "shelf";
}

/**
 * Harbor's own rows and cards. Off for kids, for TV-style cards and for every theme whose
 * card style is not "harbor" (a lost preset falls back to "flat", as `applyTheme` does).
 */
export function harborRowsActive(input: {
  preset: string;
  rowCardStyle: string;
  kids: boolean;
}): boolean {
  if (input.kids || input.rowCardStyle === "tv" || input.preset === "custom") return false;
  return getThemeById(input.preset)?.cardStyle === "harbor";
}
