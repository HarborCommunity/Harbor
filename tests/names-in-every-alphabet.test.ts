import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import type { AddonRow } from "../src/lib/addons.ts";
import type { LibraryItem } from "../src/lib/stremio.ts";
import { evaluateModule, quietImports } from "./helpers/module-dom.ts";
import { cacheParts } from "./helpers/flaky-service.ts";
import { nameKey, titleKey } from "../src/lib/name-key.ts";

// Names were compared by their Latin letters. A Russian or Japanese one has none, or only the number at its
// end, and then two different titles were one and the same.
const { isTop10, setTop10Metas } = await import("../src/lib/top10-set.ts");
const { dedupeAddonRows } = await import("../src/lib/addons.ts");
const { dedupeCwItems } = await import("../src/lib/cw-dedupe.ts");
const { cwTitleKey } = await import("../src/lib/cw-anime-identity.ts");
const { watchTitleKey } = await import("../src/lib/playback-history.ts");
const { buildLibraryNameSet } = await import("../src/views/calendar/utils.ts");
const { franchiseDedupKey } = await import("../src/lib/providers/jikan.ts");
const { epgProgramsForChannel } = await import("../src/lib/iptv/epg-resolver.ts");

const titles = (...names: string[]) =>
  names.map((name, i) => ({ _id: `tt${i}`, type: "movie", name, state: {} }) as LibraryItem);

test("a name is its letters and digits, with or without accents, in every alphabet", () => {
  assert.equal(nameKey("Pokémon: The Movie!"), "pokemonthemovie");
  assert.equal(nameKey(" ШРЁК 2 "), nameKey("шрек-2"));
  assert.equal(nameKey("The LEGO™ Movie"), nameKey("The LEGO Movie"));
  assert.equal(nameKey("⭐️ Popular"), "popular");
  assert.equal(nameKey("1️⃣ BBC ONE ᴴᴰ"), "1bbcone");
  const names = [
    "Шрек 2",
    "Такси 2",
    "バス",
    "ハス",
    "दिल",
    "दाल",
    "شمس",
    "قمر",
    "???",
    "!!!",
    "2",
    "",
  ];
  assert.equal(new Set(names.map((name) => nameKey(name))).size, names.length);
});

test("one of the ten most watched has a Russian name, and only that one is marked", (t) => {
  t.after(() => setTop10Metas([]));
  setTop10Metas([{ id: "tmdb:movie:1", name: "Анора" }]);
  assert.deepEqual([isTop10("tt1", "АНОРА"), isTop10("tt2", "Дюна")], [true, false]);
});

test("every row of a Russian add-on is there, and one that comes twice only once", () => {
  const rows = ["Популярное", "Новинки", "популярное", "Фильмы 2026", "Сериалы 2026"].map(
    (name) => ({ name, type: "movie" }) as AddonRow,
  );
  const shown = dedupeAddonRows(rows, 9).map(({ name }) => name);
  assert.deepEqual(shown, ["Популярное", "Новинки", "Фильмы 2026", "Сериалы 2026"]);
});

test("two films that have only their number in common are two, wherever one goes on or has seen one", () => {
  const two = titles("Шрек 2", "Такси 2");
  // Two titles of IMDb are two whatever they are called.
  const ofTmdb = two.map((one, i) => ({ ...one, _id: `tmdb:movie:${i + 1}` }));
  assert.equal(dedupeCwItems(ofTmdb, 9).length, 2);
  assert.notEqual(cwTitleKey(two[0]), cwTitleKey(two[1]));
  assert.notEqual(watchTitleKey("Шрек 2 (2004)"), watchTitleKey("Такси 2"));
  assert.notEqual(franchiseDedupKey("Блич 2 (2005)"), franchiseDedupKey("Наруто 2 (2005)"));
});

test("in the Calendar only what is in the library is one's own, and no show takes another one's day", async () => {
  const own = buildLibraryNameSet(titles("Медведь"));
  assert.deepEqual(
    ["медведь", "Дюна"].map((name) => own.has(`${titleKey(name)}::movie`)),
    [true, false],
  );
  const { resolveSavedCalendar } = evaluateModule(
    "src/lib/calendar-library.ts",
    quietImports({
      "./calendar-time": { localDateTimeFromIso: (date?: string) => ({ date: date ?? "" }) },
      "./name-key": { nameKey },
      "./recent-failures": cacheParts["@/lib/recent-failures"],
      "./providers/tmdb/tmdb-calendar": {
        tmdbMovieRelease: async (_: string, id: number) => ({
          name: ["", "Анора", "Дюна"][id],
          releaseDate: "2027-01-08",
        }),
        tmdbTvUpcoming: async (_: string, id: number) => ({
          name: ["", "Медведь", "Кухня"][id],
          episodes: [{ season: 1, number: 5, name: "", airDate: "2027-01-08" }],
        }),
      },
    }),
  );
  const mine = ["movie:1", "movie:2", "tv:1", "tv:2"].map((id) => ({
    id: `tmdb:${id}`,
    type: id.startsWith("tv") ? "series" : "movie",
    name: id,
    mtime: 0,
    temp: false,
  }));
  const items = await resolveSavedCalendar(mine, 2027, 0, { tmdbKey: "made-up" });
  assert.equal(items.length, 4);
});

test("a channel finds its guide by its own name, and never that of another one with the same number", () => {
  const on = (title: string) => [{ title, startMs: 0, endMs: 9 }];
  const epg = {
    byChannel: new Map([
      ["r24", on("Вести")],
      ["1", on("Время")],
    ]),
    channelMeta: new Map([
      ["r24", { displayName: "Россия 24 HD" }],
      ["1", { displayName: "Первый канал" }],
    ]),
  };
  const guide = (name: string) =>
    epgProgramsForChannel({ id: name, name, attrs: {} } as never, epg as never, new Map(), 0)?.map(
      ({ title }) => title,
    );
  assert.deepEqual(["Россия-24 HD", "Первый Канал", "Москва 24 HD"].map(guide), [
    ["Вести"],
    ["Время"],
    undefined,
  ]);
});

test("the pages of a phone show two such films, and one that comes twice only once", () => {
  const films = ["Шрек 2", "Такси 2", "ШРЁК-2", undefined].map((name, i) => ({
    id: `tt${i}`,
    name,
  }));
  type Films = typeof films;
  const shownOn = (page: string) => {
    const source = readFileSync(`src/views/mobile/mobile-${page}.tsx`, "utf8");
    const code = /^function dedupe(?:Metas|Rows)\([\s\S]*?^\}/m.exec(source)![0];
    const { outputText } = ts.transpileModule(`(${code})`, {});
    const dedupe = new Function("nameKey", "ROW_CAP", `return ${outputText}`)(nameKey, 9);
    const row = { id: "a", title: "A", metas: films };
    const shown: Films = page === "discover" ? dedupe([row], [])[0].metas : dedupe(films);
    return shown.map(({ id }) => id).join();
  };
  const pages = ["anime", "discover", "home", "movies", "shows"];
  assert.deepEqual(
    pages.map(shownOn),
    pages.map(() => "tt0,tt1,tt3"),
  );
});

test("a channel still finds its guide by its Latin letters when the rest is written another way", () => {
  const names = {
    a: "CCTV1",
    b: "BBC One",
    c: "Eurosport 1",
    d: "Россия 24 HD",
    e: "Fox 綜合",
    f: "Fox",
    g: "MBC",
  };
  const ids = Object.keys(names) as (keyof typeof names)[];
  const epg = {
    byChannel: new Map(ids.map((id) => [id, [{ title: names[id], startMs: 0, endMs: 9 }]])),
    channelMeta: new Map(ids.map((id) => [id, { displayName: names[id] }])),
  };
  const guide = (name: string) =>
    epgProgramsForChannel({ id: name, name, attrs: {} } as never, epg as never, new Map(), 0)?.[0]
      .title;
  const found = ["CCTV-1 综合", "BBC ONE ᴴᴰ", "⚽️ Eurosport 1", "Fox", "Fox 体育"].map(guide);
  assert.deepEqual(found, [names.a, names.b, names.c, names.f, names.f]);
  assert.deepEqual(
    ["Москва 24 HD", "Звезда HD", "Канал TV", "MBC مصر"].map(guide),
    Array(4).fill(undefined),
  );
});
