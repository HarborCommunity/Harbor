import raw from "@/data/christmas.json";
import type { Meta } from "@/lib/cinemeta";

type ChristmasItem = {
  imdb: string;
  title: string;
  year: number;
  type?: "series";
};

type ChristmasIndex = {
  builtAt: string;
  /** One title per door, in door order. Every id is also listed in a row. */
  advent: string[];
  /** The titles of the Christmas row on Home. */
  home: string[];
  rows: { id: string; items: ChristmasItem[] }[];
};

export type ChristmasRow = {
  id: string;
  /** Translation key of the row's title. */
  title: string;
  metas: Meta[];
};

const index = raw as ChristmasIndex;
const PAGE_SIZE = 40;

// The list ships with the app, so the page works without a TMDB key or an addon catalog.
function toMeta(item: ChristmasItem): Meta {
  return {
    id: item.imdb,
    type: item.type ?? "movie",
    name: item.title,
    poster: `https://images.metahub.space/poster/small/${item.imdb}/img`,
    background: `https://images.metahub.space/background/medium/${item.imdb}/img`,
    releaseInfo: String(item.year),
  };
}

export const CHRISTMAS_ROWS: readonly ChristmasRow[] = index.rows.map((row) => ({
  id: row.id,
  title: `christmas.row.${row.id}`,
  metas: row.items.map(toMeta),
}));

const byId = new Map(CHRISTMAS_ROWS.flatMap((row) => row.metas).map((meta) => [meta.id, meta]));

export const CHRISTMAS_ADVENT: readonly Meta[] = index.advent.flatMap((id) => byId.get(id) ?? []);

export const CHRISTMAS_HOME_PICKS: readonly Meta[] = index.home.flatMap((id) => byId.get(id) ?? []);

const AFTER_ADVENT = (CHRISTMAS_ROWS[0]?.metas ?? []).filter(
  (meta) => !index.advent.includes(meta.id),
);

/** Doors open so far: one more each December day, all of them from Christmas Eve on. */
export function adventDoorsOpen(date = new Date()): number {
  return date.getMonth() === 11 ? Math.min(date.getDate(), CHRISTMAS_ADVENT.length) : 0;
}

/** December only: today's door while the calendar runs, then a new classic each day after. */
export function christmasPick(date = new Date()): Meta {
  const door = adventDoorsOpen(date);
  if (door > 0 && date.getDate() === door) return CHRISTMAS_ADVENT[door - 1];
  return AFTER_ADVENT[date.getDate() % AFTER_ADVENT.length];
}

export function christmasRowPage(rowId: string, page: number): Promise<Meta[]> {
  const metas = CHRISTMAS_ROWS.find((row) => row.id === rowId)?.metas ?? [];
  const start = (page - 1) * PAGE_SIZE;
  if (start < 0 || start >= metas.length) return Promise.resolve([]);
  return Promise.resolve(metas.slice(start, start + PAGE_SIZE));
}
