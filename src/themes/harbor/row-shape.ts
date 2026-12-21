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

// Home's main rows, by key (never by their English name): the trending rows and the personal picks.
const HOME_MAIN_ROWS: ReadonlySet<string> = new Set([
  "tmdb-trending-movies",
  "tmdb-trending-tv",
  "cm-popular",
  "cm-trending-tv",
  "simkl-trending",
  "pinned:anilist:trending",
  "trakt-recs-movies",
  "trakt-recs-shows",
]);

/**
 * A Home row's shape: a row the user numbered stays numbered, the main rows open with one large
 * title, every other row is a shelf.
 */
export function harborHomeRowShape(key: string, opts?: { numerals?: boolean }): HarborRowShape {
  if (opts?.numerals) return "chart";
  return HOME_MAIN_ROWS.has(key) ? "spotlight" : "shelf";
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
