import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { listPager } from "../src/lib/list-pager.ts";
import * as progressiveRows from "../src/lib/progressive-rows.ts";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";

type Title = { id: string; type: string; name: string; background?: string };
type PageRow = { key: string; metas: Title[]; fetcher?: (page: number) => Promise<Title[]> };

const titles = (from: number, to: number): Title[] =>
  Array.from({ length: to - from + 1 }, (_, i) => ({
    id: `tt${from + i}`,
    type: "title",
    name: `Title ${from + i}`,
    background: "picture.jpg",
  }));

// What Cinemeta answers without a TMDB key: fifty titles per list, every genre list the same
// chart cut by genre. The drama list opens with the very titles the first row shows.
const CHARTS: Record<string, Title[]> = {
  top: titles(1, 50),
  Drama: [...titles(1, 32), ...titles(101, 118)],
  Comedy: [...titles(101, 110), ...titles(201, 240)],
};

const noop = () => {};
const nothing = () => null;
const none = () => [];

type Module = Record<string, any>;

/** Draws a page for a guest without a TMDB key and answers with the rows it hands on. */
async function guestRows(
  file: string,
  pageOf: (module: Module, show: (rows: PageRow[]) => void) => React.ComponentType,
): Promise<PageRow[]> {
  let rows: PageRow[] = [];
  const show = (next: PageRow[]) => void (rows = next);
  const chart = async (genre?: string) => CHARTS[genre ?? "top"] ?? [];
  const movieSpecs = { HERO_POOL_TARGET: 6, rotateDaily: (pool: Title[]) => pool.slice(0, 6) };
  const known: Record<string, unknown> = {
    "@/lib/cinemeta": { topSeries: chart, topMovies: chart },
    "@/lib/list-pager": { listPager },
    "@/lib/progressive-rows": progressiveRows,
    "@/components/catalog/catalog-rows": {
      CatalogRows: (props: { rows: PageRow[] }) => {
        show(props.rows);
        return null;
      },
    },
    "@/components/row": {
      Row: nothing,
      ScrollRootContext: React.createContext<HTMLElement | null>(null),
    },
    "@/lib/settings": { useSettings: () => ({ settings: { tmdbKey: "" } }) },
    "@/lib/auth": { useAuth: () => ({ authKey: null }) },
    "@/lib/profiles": {
      useProfiles: () => ({ activeProfile: null, profiles: [] }),
      anyProfileSharesStremioWith: () => false,
    },
    "@/lib/anime-hide": {
      useHideAnimeMetas: (metas: Title[]) => metas,
      useHideAnimeRows: (all: PageRow[]) => all,
    },
    "@/lib/i18n": { useT: () => (text: string) => text },
    "@/lib/view": { useScrollMemory: noop, useView: () => ({ openGrid: noop }) },
    "@/lib/page-rows": {
      applyPageRows: (all: PageRow[]) => all,
      loadPageRows: () => ({ renamed: {} }),
      hasPageRowChanges: () => false,
      resetPageRows: noop,
      usePageRows: () => ({ editMode: false, custom: {}, persist: noop, setEditMode: noop }),
    },
    "@/lib/page-collection-rows": { useCollectionRowsForPage: none },
    "./home/hooks/use-pinned-rows": { usePinnedCatalogRows: none },
    "@/views/home/hooks/use-pinned-rows": { usePinnedCatalogRows: none },
    "./home/hooks/use-cw-advance": { useCwAdvance: none },
    "@/lib/cw-dismiss": { useCwDismissVersion: () => 0, isCwDismissed: () => false },
    "@/lib/cw-order": { sortCwFinal: (items: unknown[]) => items },
    "@/lib/hover-preview/store": { publishResumeStates: noop },
    "@/lib/stremio": { ANIME_CLOUD_ID: /^$/ },
    "@/lib/local-cw": { listLocalCw: none, localCwVersion: () => 0, subscribeLocalCw: () => noop },
    "@/lib/continue-watching": { localToLibraryItem: nothing },
    "@/lib/manual-watched": {
      manualWatchedLibraryItems: none,
      manualWatchedVersion: () => 0,
      subscribeManualWatched: () => noop,
    },
    "@/lib/playback-history": { recentlyPlayed: () => new Set() },
    "@/lib/black-and-white": { blackAndWhitePage: async () => [] },
    "@/lib/stremboxd/provider": { useLetterboxd: () => ({ isActive: false }) },
    "./movies/movie-specs": movieSpecs,
    "@/views/movies/movie-specs": movieSpecs,
    "./shows/hero-curation": { bucketCopy: () => ({}) },
  };
  // The rest of the page (its picture, its buttons, its cards) plays no part in the rows.
  const decoration = new Proxy({}, { get: () => nothing });
  const mocks = new Proxy(known, {
    has: (_, name) => typeof name === "string" && /^[@.]/.test(name),
    get: (all, name: string) => all[name] ?? decoration,
  });
  const Page = pageOf(evaluateModule(file, mocks), show);
  await withDomPage(async ({ render, act }) => {
    await render(<Page />);
    await act(async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
  });
  return rows;
}

const PAGES = {
  Shows: () => guestRows("src/views/shows.tsx", (module) => module.Shows),
  Movies: () => guestRows("src/views/movies.tsx", (module) => module.Movies),
  "Shows in Big Picture": () => bigPictureRows("shows"),
  "Movies in Big Picture": () => bigPictureRows("movies"),
};

function bigPictureRows(kind: string): Promise<PageRow[]> {
  return guestRows("src/views/big-picture/use-bp-shows.ts", (module, show) => () => {
    show(module.useBpCatalogPage(kind).rows);
    return null;
  });
}

for (const [page, rowsOf] of Object.entries(PAGES)) {
  test(`${page}: a title stands in one row only, and every genre keeps its row`, async () => {
    const rows = await rowsOf();
    const byKey = new Map(rows.map((row) => [row.key, row]));
    const ids = rows.flatMap((row) => row.metas.map((m) => m.id));
    assert.equal(ids.length, new Set(ids).size, "no title comes twice");
    // The first row takes the titles 1 to 30: what is left of the drama list starts at 31.
    assert.deepEqual(
      byKey.get("cinemeta-genre-drama")?.metas.map((m) => m.id),
      [...titles(31, 32), ...titles(101, 118)].map((m) => m.id),
    );
    assert.deepEqual(
      byKey.get("cinemeta-genre-comedy")?.metas.map((m) => m.id),
      titles(201, 230).map((m) => m.id),
    );
  });
}

for (const page of ["Shows", "Movies", "Movies in Big Picture"] as const) {
  test(`${page}: "See all" of a genre still leads to its whole list`, async () => {
    const drama = (await PAGES[page]()).find((row) => row.key === "cinemeta-genre-drama");
    const all = [...(await drama!.fetcher!(1)), ...(await drama!.fetcher!(2))];
    assert.deepEqual(all, CHARTS.Drama);
  });
}
