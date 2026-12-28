import assert from "node:assert/strict";
import test from "node:test";
import { settle } from "./helpers/window-keys.tsx";
import { openHarbor } from "./helpers/harbor-page.tsx";
import { wholePage } from "./helpers/whole-page.tsx";
import { evaluateModule, quietImports } from "./helpers/module-dom.ts";
import { turns } from "./helpers/flaky-service.ts";

// The lists behind the anime rows may only be asked for one after another, twice a second. Home
// has twelve of them, so it cannot wait for the last one before it shows the first poster.

const { Home } = await import("@/views/home");

type Meta = { id: string; name: string };
type Row = { key: string; metas: Meta[] };
type Answer = Meta[] | Promise<Meta[]>;

const LISTS = ["jikanTopAiring", "jikanNewReleases", "jikanTopPopular", "jikanUpcoming"];
const page = (list: string, number: number): Meta[] =>
  Array.from({ length: 25 }, (_, i) => ({ id: `${list}-${number}-${i}`, name: `${list} ${i}` }));

/** `known`: so many pages of every list are still in memory. */
function builder(answer: (list: string, page: number) => Answer, known = 0) {
  const asked: string[] = [];
  const lists = LISTS.map((list) => [
    list,
    Object.assign(
      async (number: number) => {
        asked.push(`${list} ${number}`);
        return answer(list, number);
      },
      { peek: (number: number) => (number <= known ? page(list, number) : null) },
    ),
  ]);
  const { buildAnimeHomeRows } = evaluateModule(
    "src/views/home/home-rows.ts",
    quietImports({
      "@/lib/providers/jikan": {
        ...Object.fromEntries(lists),
        stripFranchiseSuffix: (name: string) => name,
      },
    }),
  );
  return { asked, build: buildAnimeHomeRows as (early?: (rows: Row[]) => void) => Promise<Row[]> };
}
const sizes = (rows: Row[]) => rows.map(({ key, metas }) => `${key} ${metas.length}`);
const ROWS = ["anime-airing", "anime-new", "anime-popular", "anime-upcoming"];

test("every row is there with its first page, and gets longer when the rest has come", async () => {
  let rest!: () => void;
  const waits = new Promise<void>((done) => (rest = done));
  const { asked, build } = builder(async (list, number) => {
    if (number > 1) await waits;
    return page(list, number);
  }, 1);
  const early: Row[][] = [];
  const all = build((rows) => early.push(rows));
  await turns();
  assert.deepEqual(early.map(sizes), [ROWS.map((row) => `${row} 25`)]);
  assert.deepEqual(asked.slice(0, 4), LISTS.map((list) => `${list} 1`)); // prettier-ignore
  rest();
  const rows = await all;
  assert.deepEqual(sizes(rows), ROWS.map((row) => `${row} 60`)); // prettier-ignore
  assert.equal(early.length, 1);
  rows.forEach((row, i) => assert.deepEqual(row.metas.slice(0, 25), early[0][i].metas));
});

test("rows that are known already are drawn once", async () => {
  const { build } = builder(page, 3);
  const early: Row[][] = [];
  assert.deepEqual(sizes(await build((rows) => early.push(rows))), ROWS.map((row) => `${row} 60`)); // prettier-ignore
  assert.deepEqual(early, []);
});

test("a page that does not come, and a title that is in two of them, spoil nothing", async () => {
  const { build } = builder((list, number) => {
    if (list === "jikanNewReleases") throw new Error("offline");
    if (list === "jikanUpcoming" && number === 1) throw new Error("offline");
    return page(list, list === "jikanTopPopular" ? 1 : number);
  });
  const early: Row[][] = [];
  assert.deepEqual(sizes(await build((rows) => early.push(rows))), [
    "anime-airing 60",
    "anime-popular 25",
    "anime-upcoming 50",
  ]);
  assert.deepEqual(early.map(sizes), [["anime-airing 25", "anime-popular 25"]]);
});

/**
 * The anime service answers the first page of every list, and the others after `rest`. The first
 * page of what is upcoming holds only three titles, too few for a row.
 */
function firstPages() {
  let rest!: () => void;
  const waits = new Promise<void>((done) => (rest = done));
  const before = () => {
    localStorage.clear();
    const others = globalThis.fetch;
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.hostname === "relations.yuna.moe") return Response.json([]);
      if (url.hostname !== "api.tenrai.org") return others(input, init);
      const first = url.searchParams.get("page") === "1";
      if (!first) await waits;
      const list = url.pathname + url.search;
      const from = [...list].reduce((sum, c) => sum * 31 + c.charCodeAt(0), 0) % 1e9;
      return Response.json({
        data: Array.from({ length: first && list.includes("upcoming") ? 3 : 25 }, (_, i) => ({
          mal_id: from + i,
          title: `Anime ${String.fromCharCode(97 + i).repeat(3)}${from}`,
          type: "TV",
        })),
      });
    }) as typeof fetch;
  };
  return { before, rest };
}
const ANIME = ["Trending Anime", "New Anime Releases", "Popular Anime", "Upcoming Anime"];

test("Home shows its anime rows before the last list has come", async (t) => {
  const { before, rest } = firstPages();
  const view = await openHarbor(wholePage(<Home active />), before);
  t.after(view.unmount);
  const rows = () => {
    const heads = [...document.querySelectorAll("h2, h3")].map((head) => head.textContent!);
    return ANIME.filter((name) => heads.some((head) => head.includes(name)));
  };
  await settle(3_500);
  assert.deepEqual(rows(), ANIME.slice(0, 3));
  rest();
  await settle(6_000);
  assert.deepEqual(rows(), ANIME);
});

test("and so does Big Picture", async (t) => {
  let rest!: (rows: Row[]) => void;
  const row = (key: string) => ({ key, metas: [] });
  const buildAnimeHomeRows = (early: (rows: Row[]) => void) => {
    early([row("first")]);
    return new Promise<Row[]>((done) => (rest = done));
  };
  const none = { items: new Map() };
  const { useBpExtraRows } = evaluateModule(
    "src/views/big-picture/use-bp-extra-rows.ts",
    quietImports({
      "@/views/home/home-rows": { buildAnimeHomeRows },
      "@/lib/settings": { useSettings: () => ({ settings: { hideContent: {}, homeRows: {} } }) },
      "@/lib/trakt/provider": { useTrakt: () => ({}) },
      "@/lib/simkl/provider": { useSimkl: () => ({}) },
      "@/lib/custom-lists": { useCustomLists: () => [] },
      "@/lib/page-collection-rows": { useCollectionRowsForPage: () => [] },
      "@/lib/media-favorites": { useMediaFavorites: () => none },
      "@/lib/local-watchlist": { useLocalWatchlist: () => none },
      "@/views/home/hooks/use-pinned-rows": { usePinnedRows: () => [] },
    }),
  );
  let keys: string[] = [];
  function Page() {
    keys = useBpExtraRows().after.map(({ key }: Row) => key);
    return null;
  }
  const view = await openHarbor(<Page />, () => {});
  t.after(view.unmount);
  assert.deepEqual(keys, ["first"]);
  rest([row("first"), row("last")]);
  await settle();
  assert.deepEqual(keys, ["first", "last"]);
});
