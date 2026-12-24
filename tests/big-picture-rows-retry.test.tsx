import assert from "node:assert/strict";
import test from "node:test";
import * as progressive from "../src/lib/progressive-rows.ts";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";
import { LATER, cacheParts, flaky, stopClock, turns } from "./helpers/flaky-service.ts";

type Page = { rows: { key: string }[]; hero: unknown[]; loading: boolean; failed: boolean };
const film = (id: string) => ({ id, name: id, poster: id, background: id });
const films = (n: number) => [1, 2, 3, 4].map((i) => film(`${n}${i}`));
const row = (key: string) => ({ key, type: "movie", name: key, metas: [film(key)] });
const settings = { tmdbKey: "key", region: "US", homeMode: "", homeRows: {} };
const none = { rows: [], hero: [] };

/** Opens the page anew, lets it load, and gives what it shows: its rows, or how it stands. */
const visits = (
  t: any,
  file: string,
  use: (module: Record<string, any>) => Page,
  mocks: Record<string, unknown>,
  look: (visit: () => Promise<string>) => Promise<void>,
) =>
  withDomPage(async ({ render, act, window }) => {
    stopClock(t, window);
    const same = (list: unknown[]) => list;
    const module = evaluateModule(
      file,
      quietImports({
        ...cacheParts,
        "@/lib/settings": { useSettings: () => ({ settings }) },
        "@/lib/auth": { useAuth: () => ({ authKey: null }) },
        "@/lib/anime-hide": { useHideAnimeRows: same, useHideAnimeMetas: same },
        ...mocks,
      }),
    );
    let page: Page | undefined;
    const View = () => {
      page = use(module);
      return null;
    };
    let count = 0;
    await look(async () => {
      await render(<View key={(count += 1)} />);
      await act(turns);
      if (page!.rows.length > 0) return page!.rows.map((r) => r.key).join(" ");
      return page!.loading ? "loading" : page!.failed ? "failed" : "empty";
    });
  });

const home = (
  t: any,
  tmdb: ReturnType<typeof flaky>,
  more: { cinemeta?: unknown; addons?: ReturnType<typeof flaky>; lastTime?: unknown },
  look: (visit: () => Promise<string>, saved: unknown[]) => Promise<void>,
) => {
  const saved: unknown[] = [];
  const mocks = {
    "@/views/home/home-rows": {
      buildTmdbRows: tmdb.fetch,
      buildCinemetaRows: async () => more.cinemeta ?? none,
      isStreamingServiceRow: () => false,
      mergeRows: (base: unknown[], addons: unknown[]) => [...base, ...addons],
    },
    "@/views/anime": { isAnimeRow: () => false },
    "@/lib/addons": { loadAddonRows: more.addons?.fetch ?? (async () => []) },
    "@/lib/home-customization": { applyHomeRowCustomization: (rows: unknown[]) => rows },
    "./bp-home-cache": {
      bpHomeCacheLoad: async () => more.lastTime ?? null,
      bpHomeCacheSave: async (_key: string, built: unknown) => void saved.push(built),
    },
    "./use-bp-extra-rows": { useBpExtraRows: () => ({ before: [], after: [] }) },
  };
  return visits(
    t,
    "src/views/big-picture/use-bp-catalog.ts",
    (module) => module.useBpCatalog(),
    mocks,
    (visit) => look(visit, saved),
  );
};
const built = (keys: string[], failed = 0, missing = 0) => ({
  rows: keys.map(row),
  hero: [],
  failed,
  missing,
});

test("Home that found nothing says so again, and builds again after a minute", (t) => {
  const tmdb = flaky(new Error("offline"), built(["a", "b"]));
  return home(t, tmdb, {}, async (visit) => {
    assert.equal(await visit(), "failed");
    t.mock.timers.tick(LATER);
    assert.equal(await visit(), "a b");
    t.mock.timers.tick(LATER);
    assert.equal(await visit(), "a b");
    assert.equal(tmdb.asked.length, 2, "a whole Home is kept");
  });
});

test("Home keeps the rows of last time when nothing answers", (t) =>
  home(
    t,
    flaky(built([])),
    { lastTime: { rows: [row("old")], hero: [] } },
    async (visit, saved) => {
      assert.equal(await visit(), "old");
      assert.deepEqual(saved, []);
    },
  ));

test("Home gets the rows that failed at the next visit after a minute", (t) => {
  const tmdb = flaky(built(["a"], 1), built(["a", "b"]));
  return home(t, tmdb, {}, async (visit) => {
    assert.equal(await visit(), "a");
    assert.equal(await visit(), "a");
    assert.equal(tmdb.asked.length, 1, "not again within the minute");
    t.mock.timers.tick(LATER);
    assert.equal(await visit(), "a b");
  });
});

test("Home asks once more for a row that came empty, and then takes it for empty", (t) => {
  const tmdb = flaky(built(["a"], 0, 1));
  return home(t, tmdb, {}, async (visit) => {
    for (let i = 0; i < 4; i += 1) {
      assert.equal(await visit(), "a");
      t.mock.timers.tick(LATER);
    }
    assert.equal(tmdb.asked.length, 2);
  });
});

test("Home built from Cinemeta in place of TMDB goes back to TMDB", (t) => {
  const tmdb = flaky(new Error("offline"), built(["a"]));
  return home(t, tmdb, { cinemeta: built(["cinemeta"]) }, async (visit) => {
    assert.equal(await visit(), "cinemeta");
    t.mock.timers.tick(LATER);
    assert.equal(await visit(), "a");
  });
});

test("the rows of the add-ons come back too, and are not lost to a later failure", (t) => {
  const addons = flaky(new Error("offline"), [row("addon")], new Error("offline"));
  const tmdb = flaky(built(["a"]), built(["a"], 1), built(["a", "b"]));
  return home(t, tmdb, { addons }, async (visit) => {
    assert.equal(await visit(), "a");
    t.mock.timers.tick(LATER);
    assert.equal(await visit(), "a addon");
    t.mock.timers.tick(LATER);
    assert.equal(await visit(), "a addon");
  });
});

test("a poorer answer never takes the place of a fuller Home", (t) => {
  const seven = ["a", "b", "c", "d", "e", "f", "g"];
  const tmdb = flaky(
    built(seven, 0, 1),
    built(["a"], 0, 7),
    new Error("offline"),
    built([...seven, "h"]),
  );
  return home(t, tmdb, { cinemeta: built(["cinemeta"]) }, async (visit, saved) => {
    const onDisk = () => (saved.at(-1) as Page).rows.length;
    for (const opening of ["half down", "all down"]) {
      assert.equal(await visit(), seven.join(" "), opening);
      t.mock.timers.tick(6 * LATER);
    }
    assert.equal(await visit(), seven.join(" "));
    assert.equal(onDisk(), 7);
    t.mock.timers.tick(16 * LATER);
    assert.equal(await visit(), [...seven, "h"].join(" "));
    assert.equal(onDisk(), 8);
  });
});

const GENRES = 13;
const movies = (
  t: any,
  specs: Record<string, ReturnType<typeof flaky>>,
  cinemeta: ReturnType<typeof flaky>,
  look: (visit: () => Promise<string>) => Promise<void>,
) =>
  visits(
    t,
    "src/views/big-picture/use-bp-shows.ts",
    (module) => module.useBpCatalogPage("movies"),
    {
      "@/lib/progressive-rows": progressive,
      "@/lib/cinemeta": { topMovies: cinemeta.fetch },
      "@/lib/list-pager": { listPager: () => undefined },
      "@/lib/page-rows": {
        loadPageRows: () => ({ order: [], hidden: [], renamed: {} }),
        applyPageRows: (rows: unknown[]) => rows,
      },
      "@/lib/page-collection-rows": { useCollectionRowsForPage: () => [] },
      "@/views/home/hooks/use-pinned-rows": { usePinnedCatalogRows: () => [] },
      "@/views/movies/movie-specs": {
        buildMovieHero: async () => [film("hero")],
        rotateDaily: (list: unknown[]) => list,
        movieSpecs: () =>
          Object.entries(specs).map(([key, s]) => ({ key, title: key, fetcher: s.fetch })),
      },
    },
    look,
  );

test("a row of Movies that failed is asked for again, alone", (t) => {
  const specs = { a: flaky(films(1)), b: flaky(new Error("offline"), films(2)) };
  return movies(t, specs, flaky([]), async (visit) => {
    assert.equal(await visit(), "a");
    assert.equal(await visit(), "a");
    assert.equal(specs.b.asked.length, 1, "not again within the minute");
    t.mock.timers.tick(LATER);
    assert.equal(await visit(), "a b");
    t.mock.timers.tick(LATER);
    assert.equal(await visit(), "a b");
    assert.equal(specs.a.asked.length, 1);
    assert.equal(specs.b.asked.length, 2, "a whole page is kept");
  });
});

test("Movies built from Cinemeta in place of TMDB goes back to TMDB", (t) =>
  movies(t, { a: flaky([], films(1)) }, flaky(films(9)), async (visit) => {
    assert.match(await visit(), /^cinemeta-top/);
    t.mock.timers.tick(LATER);
    assert.equal(await visit(), "a");
  }));

/** How often `asked` grew when the page is opened once a minute for forty minutes. */
const tries = async (t: any, visit: () => Promise<string>, asked: string[]) => {
  let count = 0;
  for (let minute = 0; minute < 40; minute += 1) {
    const before = asked.length;
    await visit();
    if (asked.length > before) count += 1;
    t.mock.timers.tick(LATER);
  }
  return count;
};

test("Home and Movies ask less and less often for a row that never comes", async (t) => {
  await t.test("Home", (t) => {
    const tmdb = flaky(built(["a"], 1));
    return home(t, tmdb, {}, async (visit) => assert.equal(await tries(t, visit, tmdb.asked), 5));
  });
  await t.test("Movies", (t) => {
    const b = flaky([]);
    return movies(t, { a: flaky(films(1)), b }, flaky([]), async (visit) =>
      assert.equal(await tries(t, visit, b.asked), 5),
    );
  });
});

test("Movies that found nothing is not kept as an empty page", (t) => {
  const cinemeta = flaky(...Array(GENRES + 1).fill(new Error("offline")), films(9));
  return movies(t, {}, cinemeta, async (visit) => {
    assert.equal(await visit(), "failed");
    assert.match(await visit(), /^cinemeta-top/);
  });
});
