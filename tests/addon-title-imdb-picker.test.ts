// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test, { type TestContext } from "node:test";
import "./_localstorage-stub.ts";
import * as idPrefixes from "../src/lib/addon-id-prefixes.ts";
import { addonIssueKey, addonIssues, recordAddonResult } from "../src/lib/addon-issues.ts";
import * as addonUrl from "../src/lib/addon-url.ts";
import * as adultFilter from "../src/lib/addons-store/adult-filter.ts";
import * as addonsModule from "../src/lib/addons.ts";
import type { Addon } from "../src/lib/addons.ts";
import * as cache from "../src/lib/cache.ts";
import * as cinemeta from "../src/lib/cinemeta.ts";
import type { Meta } from "../src/lib/cinemeta.ts";
import * as metadataPolicy from "../src/lib/metadata-policy.ts";
import * as pickerCache from "../src/lib/picker-cache.ts";
import * as failures from "../src/lib/recent-failures.ts";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import * as addonDetect from "../src/lib/streams/addon-detect.ts";
import { fetchAddonStreams } from "../src/lib/streams/addons.ts";
import * as animeIdentity from "../src/lib/streams/anime-identity-core.ts";
import * as pluginModule from "../src/lib/streams/plugins/addon.ts";
import * as pluginDetail from "../src/lib/streams/plugins/extension/detail.ts";
import * as streamIds from "../src/lib/streams/stream-ids.ts";
import * as prefetchModule from "../src/lib/streams/prefetch-request.ts";
import * as titleLookup from "../src/lib/streams/title-imdb-lookup.ts";
import type { PlayEpisode } from "../src/lib/view.tsx";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";
import { evaluateModule } from "./helpers/module-dom.ts";

const RINGS = "The Lord of the Rings: The Rings of Power";

const imdbStreams = {
  manifest: {
    id: "imdb-streams",
    name: "Streams",
    resources: ["stream"],
    types: ["movie", "series"],
    idPrefixes: ["tt"],
  },
  transportUrl: "https://streams.example/manifest.json",
} as unknown as Addon;

const mxStreams = {
  manifest: {
    id: "mx-streams",
    name: "MX",
    resources: [{ name: "stream", types: ["series"], idPrefixes: ["mx:"] }],
    types: ["series"],
  },
  transportUrl: "https://mx.example/manifest.json",
} as unknown as Addon;

const rings: Meta = {
  id: "mx:507:the-rings-of-power",
  type: "series",
  name: RINGS,
  releaseInfo: "2022",
  addonOrigin: { id: "mx-streams", name: "MX" },
};

/** The same title with streams of its own for its first episode only. */
const partly: Meta = {
  ...rings,
  videos: [
    { id: "v1", season: 1, episode: 1, streams: [{ url: "https://a.test/1.mp4" }] },
    { id: "v3", season: 1, episode: 3 },
  ],
};

/** The real `useImdbId` over a scripted title search; `answer` settles the oldest open search unless told which. */
function imdbHook(byTmdb: string | null = null) {
  const asked: unknown[][] = [];
  const open: Array<(id: string | null) => void> = [];
  const h = hookHarness("src/views/play-picker/use-imdb-id.ts", "useImdbId", {
    "@/lib/cinemeta": cinemeta,
    "@/lib/providers/anime-kitsu-addon": { animeKitsuMeta: async () => null },
    "@/lib/providers/anime-mapping": {
      externalToKitsu: async () => null,
      kitsuToImdb: async () => null,
    },
    "@/lib/providers/tmdb": { tmdbImdbId: async () => byTmdb },
    "@/lib/streams/title-imdb-lookup": {
      ...titleLookup,
      findImdbByTitle: (...args: unknown[]) => {
        asked.push(args);
        return new Promise<string | null>((resolve) => open.push(resolve));
      },
    },
  });
  return {
    asked,
    render: (
      meta: Meta,
      options: { addons?: Addon[] | null; enabled?: boolean; episode?: PlayEpisode } = {
        addons: [imdbStreams],
      },
    ) => h.render(meta, byTmdb ? "key" : undefined, options),
    answer: async (id: string | null, which = 0) => {
      open.splice(which, 1)[0]?.(id);
      await flushPromises();
    },
  };
}

const searching = { id: null, verified: false, settled: false, pending: true };
const matched = (id: string | null) => ({ id, verified: false, settled: true, pending: false });

test("a title no addon can stream is held until its name lookup answers", async () => {
  const h = imdbHook();
  assert.equal(h.render(rings, { addons: null }).pending, false, "the addons are not loaded yet");
  assert.deepEqual(h.asked, []);
  assert.deepEqual(h.render(rings, { addons: [imdbStreams] }), searching);
  assert.deepEqual(h.asked, [["series", RINGS, "2022"]]);
  await h.answer("tt7631058");
  assert.deepEqual(h.render(rings, { addons: [imdbStreams] }), matched("tt7631058"));
  assert.deepEqual(h.render(rings, { addons: [imdbStreams] }), matched("tt7631058"));
  assert.equal(h.asked.length, 1, "one search per title");
});

test("a title without a match is released with no id", async () => {
  const h = imdbHook();
  h.render(rings, { addons: [imdbStreams] });
  await h.answer(null);
  assert.deepEqual(h.render(rings, { addons: [imdbStreams] }), matched(null));
});

test("a title is searched with the year of its date when nothing else names one", () => {
  const { releaseInfo: _, ...undated } = rings;
  const yearAskedFor = (dates: Partial<Meta>) => {
    const h = imdbHook();
    h.render({ ...undated, ...dates }, { addons: [imdbStreams] });
    return h.asked.map(([, , release]) => release);
  };
  const released = "1995-03-04T00:00:00.000Z";
  assert.deepEqual(yearAskedFor({}), [undefined]);
  assert.deepEqual(yearAskedFor({ released }), [released]);
  assert.deepEqual(yearAskedFor({ releaseDate: "1996-01-01", released }), ["1996-01-01"]);
  assert.deepEqual(yearAskedFor({ releaseInfo: "1997", released }), ["1997"]);
  assert.deepEqual(yearAskedFor({ releaseInfo: "Ended", released }), [released]);
});

test("only a title with a TMDB id takes the first of several with its name", () => {
  const takesFirst = (id: string) => {
    const h = imdbHook();
    h.render({ id, type: "series", name: "Shogun" }, { addons: [imdbStreams] });
    return h.asked.map(([, , , loose]) => loose);
  };
  assert.deepEqual(takesFirst("tmdb:tv:126308"), [true]);
  assert.deepEqual(takesFirst("mx:507:shogun"), [false]);
});

test("a title its own addon streams is not held or searched for", () => {
  const h = imdbHook();
  assert.equal(h.render(rings, { addons: [imdbStreams, mxStreams] }).pending, false);
  assert.deepEqual(h.asked, []);
});

test("a title is looked up for an episode without streams although another one has some", async () => {
  const h = imdbHook();
  const at = (episode: number) =>
    h.render(partly, { addons: [imdbStreams], episode: { season: 1, episode } });
  assert.equal(at(1).pending, false);
  assert.deepEqual(h.asked, []);
  assert.deepEqual(at(3), searching);
  await h.answer("tt7631058");
  assert.deepEqual(at(3), matched("tt7631058"));
  assert.equal(at(1).id, null, "the episode with streams keeps to them");
});

test("a title whose addon names its IMDb id is searched with it at once", () => {
  const named = { ...rings, imdb_id: "tt7631058" };
  const known = { id: "tt7631058", verified: true, settled: true, pending: false };
  try {
    for (const settings of [{}, { addonOnlyMetadata: true }, { cinemetaEnabled: false }]) {
      localStorage.setItem("harbor.settings", JSON.stringify(settings));
      const h = imdbHook();
      const label = JSON.stringify(settings);
      assert.deepEqual(h.render(named, { addons: [imdbStreams] }), known, label);
      assert.equal(h.render(named, { addons: [imdbStreams, mxStreams] }).id, null, label);
      assert.equal(h.render(named, { addons: [imdbStreams], enabled: false }).id, null, label);
      assert.deepEqual(h.asked, [], label);
    }
  } finally {
    localStorage.removeItem("harbor.settings");
  }
});

test("an episode with streams of its own needs no IMDb id that its addon names", () => {
  const h = imdbHook();
  const at = (episode: number) =>
    h.render(
      { ...partly, imdb_id: "tt7631058" },
      { addons: [imdbStreams], episode: { season: 1, episode } },
    ).id;
  assert.deepEqual([at(3), at(1)], ["tt7631058", null]);
});

test("a view that names no addons or is switched off searches for nothing", () => {
  const h = imdbHook();
  assert.equal(h.render(rings, {}).pending, false);
  assert.equal(h.render(rings, { addons: [imdbStreams], enabled: false }).pending, false);
  assert.deepEqual(h.asked, []);
});

test("an answer for the previous title is not used for the next one", async () => {
  const h = imdbHook();
  h.render(rings, { addons: [imdbStreams] });
  const next = { ...rings, id: "mx:9:other", name: "Other" };
  assert.equal(h.render(next, { addons: [imdbStreams] }).pending, true);
  await h.answer("tt7631058");
  assert.deepEqual(h.render(next, { addons: [imdbStreams] }), searching);
  await h.answer("tt9");
  assert.equal(h.render(next, { addons: [imdbStreams] }).id, "tt9");
});

test("the match of the previous title is gone as soon as the next one opens", async () => {
  const h = imdbHook();
  h.render(rings, { addons: [imdbStreams] });
  await h.answer("tt7631058");
  assert.equal(h.render(rings, { addons: [imdbStreams] }).id, "tt7631058");
  const next = { ...rings, id: "mx:9:other", name: "Other" };
  assert.deepEqual(h.render(next, { addons: [imdbStreams] }), searching);
});

test("a late answer for the previous title does not reopen the lookup of the next one", async () => {
  const h = imdbHook();
  h.render(rings, { addons: [imdbStreams] });
  const next = { ...rings, id: "mx:9:other", name: "Other" };
  h.render(next, { addons: [imdbStreams] });
  await h.answer("tt9", 1);
  await h.answer("tt7631058");
  assert.deepEqual(h.render(next, { addons: [imdbStreams] }), matched("tt9"));
});

test("an IMDb title resolves to itself at once", () => {
  const h = imdbHook();
  const meta = { ...rings, id: "tt7631058" };
  h.render(meta, { addons: [imdbStreams] });
  assert.deepEqual(h.render(meta, { addons: [imdbStreams] }), {
    id: "tt7631058",
    verified: true,
    settled: true,
    pending: false,
  });
  assert.deepEqual(h.asked, []);
});

test("a title without a known IMDb id goes by the same name search", async () => {
  const h = imdbHook();
  const film: Meta = { id: "tmdb:movie:1", type: "movie", name: "Dune", releaseInfo: "2021" };
  h.render(film);
  await flushPromises();
  assert.deepEqual(h.asked, [["movie", "Dune", "2021", true]], "with the wider rule");
  await h.answer("tt1160419");
  assert.deepEqual(h.render(film), matched("tt1160419"));
});

test("a title Harbor knows goes by the IMDb id it came with instead of its name", async () => {
  const film: Meta = { id: "tmdb:movie:1", type: "movie", name: "Dune", imdb_id: "tt1160419" };
  const h = imdbHook();
  h.render(film);
  await flushPromises();
  assert.deepEqual(h.asked, []);
  const known = { id: "tt1160419", verified: true, settled: true, pending: false };
  assert.deepEqual(h.render(film), known);
  const byTmdb = imdbHook("tt15239678");
  byTmdb.render(film);
  await flushPromises();
  assert.equal(byTmdb.render(film).id, "tt15239678", "TMDB knows it best");
});

test("with Cinemeta turned off only a title with a TMDB id is still searched for by name", async () => {
  const asked = async (id: string) => {
    const h = imdbHook();
    h.render({ id, type: "movie", name: "Dune" });
    await flushPromises();
    return h.asked.length;
  };
  assert.deepEqual([await asked("tvdb:1"), await asked("tmdb:movie:1")], [1, 1]);
  localStorage.setItem("harbor.settings", JSON.stringify({ cinemetaEnabled: false }));
  try {
    assert.deepEqual([await asked("tvdb:1"), await asked("tmdb:movie:1")], [0, 1]);
  } finally {
    localStorage.removeItem("harbor.settings");
  }
});

test("the name of an adult title that Harbor knows is not searched for either", async () => {
  const film: Meta = { id: "tmdb:movie:1", type: "movie", name: "Dune", adult: true };
  const h = imdbHook();
  h.render(film);
  await flushPromises();
  assert.deepEqual(h.asked, []);
  assert.deepEqual(h.render(film), { id: null, verified: false, settled: true, pending: false });
  const known = imdbHook("tt1160419");
  known.render(film);
  await flushPromises();
  assert.equal(known.render(film).id, "tt1160419", "TMDB is still asked by the title's id");
});

test("a title that opens without its name is searched for once the name is there", async () => {
  const h = imdbHook();
  const film: Meta = { id: "tmdb:movie:1", type: "movie", name: "", releaseInfo: "2021" };
  h.render(film);
  await h.answer(null);
  assert.equal(h.render(film).settled, true);
  const named = { ...film, name: "Dune" };
  h.render(named);
  assert.equal(h.render(named).settled, false, "it waits for the new answer");
  await flushPromises();
  assert.deepEqual(h.asked.at(-1), ["movie", "Dune", "2021", true]);
  await h.answer("tt1160419");
  assert.deepEqual(h.render(named), matched("tt1160419"));
  h.render({ ...film, name: "Dune: Part One" });
  await flushPromises();
  assert.equal(h.asked.length, 2, "another name for it changes nothing");
  assert.deepEqual(h.render({ ...film, name: "Dune: Part One" }), matched("tt1160419"));
});

test("a title found by its id does not close again when its name arrives", async () => {
  const h = imdbHook("tt1160419");
  const film: Meta = { id: "tmdb:movie:1", type: "movie", name: "" };
  h.render(film);
  await flushPromises();
  assert.equal(h.render(film).id, "tt1160419");
  const named = { ...film, name: "Dune" };
  assert.equal(h.render(named).id, "tt1160419");
  assert.equal(h.render(named).id, "tt1160419");
  assert.deepEqual(h.asked, []);
});

test("stream ids stay unset while the lookup is open", async () => {
  const built: unknown[] = [];
  const h = hookHarness("src/views/play-picker/use-stream-ids.ts", "useStreamIds", {
    "@/lib/streams/anime-identity": {
      buildStreamIdsWithIdentity: async (id: string, _episode: unknown, imdbId: string | null) => {
        built.push(imdbId);
        return imdbId ? [id, imdbId] : [id];
      },
    },
  });
  const render = (imdbId: string | null, pending?: boolean) =>
    h.render(rings, undefined, imdbId, pending);
  render(null, true);
  await flushPromises();
  assert.equal(render(null, true), null);
  assert.deepEqual(built, []);
  render("tt7631058", false);
  await flushPromises();
  assert.deepEqual(render("tt7631058", false), [rings.id, "tt7631058"]);
  assert.equal(render(null, true), null, "a new lookup takes the old ids away in the same render");
  assert.equal(render("tt9", false), null, "ids from before the lookup never start a search");
  await flushPromises();
  assert.deepEqual(render("tt9"), [rings.id, "tt9"], "a view without a lookup never waits");
});

const lookupImports = {
  "@/lib/addon-id-prefixes": idPrefixes,
  "@/lib/addon-url": addonUrl,
  "@/lib/addons": addonsModule,
  "@/lib/addons-store/adult-filter": adultFilter,
  "@/lib/cache": cache,
  "@/lib/cinemeta": cinemeta,
  "@/lib/metadata-policy": metadataPolicy,
  "@/lib/recent-failures": failures,
  "@/lib/safe-fetch": {},
  "./addon-detect": addonDetect,
  "./plugins/addon": pluginModule,
  "./plugins/extension/detail": pluginDetail,
};

/** The real title search over a scripted network. */
function titleSearch(reply: (url: string) => Promise<unknown>) {
  const urls: string[] = [];
  const signals: unknown[] = [];
  const timers = new Map<number, { ms: number; run: () => void }>();
  let timerId = 0;
  const h = hookHarness(
    "src/lib/streams/title-imdb-lookup.ts",
    "findImdbByTitle",
    {
      ...lookupImports,
      "@/lib/safe-fetch": {
        safeFetch: (url: string, init?: RequestInit) => {
          urls.push(url);
          signals.push(init?.signal);
          return reply(url);
        },
      },
    },
    {
      setTimeout: (run: () => void, ms: number) => (timers.set(++timerId, { ms, run }), timerId),
      clearTimeout: (id: number) => void timers.delete(id),
    },
  );
  const find = (
    type: string,
    name: string | undefined,
    year: string | undefined,
    loose?: boolean,
  ): Promise<string | null> => h.render(type, name, year, loose);
  return { find, urls, signals, timers };
}

const metas = [{ id: "tt7631058", name: RINGS, releaseInfo: "2022-" }];

test("a found title is searched once per session", async () => {
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas }) }));
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058");
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058");
  assert.deepEqual(s.urls, [
    `https://v3-cinemeta.strem.io/catalog/series/top/search=${encodeURIComponent(RINGS)}.json`,
  ]);
  assert.equal(s.timers.size, 0, "no timer is left behind");
});

test("another spelling of the same name and year is not searched for again", async () => {
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas }) }));
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058");
  assert.equal(await s.find("series", ` ${RINGS.toUpperCase()} `, "Sep 2022"), "tt7631058");
  assert.equal(s.urls.length, 1);
  assert.equal(await s.find("series", RINGS, "1999"), null, "another year is another title");
  assert.equal(s.urls.length, 2);
});

test("a name with an accent and one without it keep answers of their own", async () => {
  const both = [
    { id: "tt1", name: "Amélie", releaseInfo: "2001" },
    { id: "tt2", name: "Amelie", releaseInfo: "2001" },
  ];
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas: both }) }));
  assert.equal(await s.find("movie", "Amélie", "2001"), "tt1");
  assert.equal(await s.find("movie", "Amelie", "2001"), null, "either may be meant");
  assert.equal(await s.find("movie", "Amélie", "2001"), "tt1");
});

test("a title Harbor knows takes the first of several entries that fit, an addon's title none", async () => {
  const search = (list: unknown[]) =>
    titleSearch(async () => ({ ok: true, json: async () => ({ metas: list }) }));
  const undated = [{ id: "tt5", name: "Dune" }];
  assert.equal(await search(undated).find("movie", " dune ", "2021", true), "tt5");
  assert.equal(await search(undated).find("movie", "Dune", "2021"), null);
  const twins = ["tt1", "tt2"].map((id) => ({ id, name: "Dune", releaseInfo: "2021" }));
  assert.equal(await search(twins).find("movie", "Dune", "2021", true), "tt1");
  assert.equal(await search(twins).find("movie", "Dune", undefined, true), "tt1");
  assert.equal(await search(twins).find("movie", "Dune", "2021"), null);
  const other = { id: "tt3", name: "Dune", releaseInfo: "1984" };
  assert.equal(await search([other]).find("movie", "Dune", "2021", true), null);
  assert.equal(await search([...undated, twins[0]]).find("movie", "Dune", "2021", true), "tt1");
  const junk = [null, { id: 7, name: "Dune" }, { id: "tt4", name: 1 }, { id: "ttx", name: "Dune" }];
  assert.equal(await search(junk).find("movie", "Dune", "2021", true), null);
});

test("the wider rule for a title Harbor knows does not answer for an addon's title", async () => {
  const list = [{ id: "tt5", name: "Dune" }];
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas: list }) }));
  assert.equal(await s.find("movie", "Dune", "2021", true), "tt5");
  assert.equal(await s.find("movie", "Dune", "2021"), null);
  assert.equal(await s.find("movie", "Dune", "2021", true), "tt5");
  assert.equal(s.urls.length, 2);
});

test("a movie and a series with the same name and year are searched separately", async () => {
  const s = titleSearch(async (url) => {
    const id = url.includes("/movie/") ? "tt1" : "tt2";
    return { ok: true, json: async () => ({ metas: [{ ...metas[0], id }] }) };
  });
  assert.equal(await s.find("series", RINGS, "2022"), "tt2");
  assert.equal(await s.find("movie", RINGS, "2022"), "tt1");
});

test("a title without a name is not searched for", async () => {
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas }) }));
  assert.equal(await s.find("series", undefined, "2022"), null);
  assert.equal(await s.find("series", " ", "2022"), null);
  assert.deepEqual(s.urls, []);
});

test("a name that is no text gives no id instead of an error the picker waits on", async () => {
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas }) }));
  for (const name of [1917, true, [], {}]) {
    assert.equal(await s.find("movie", name as unknown as string, "2019"), null);
  }
  assert.deepEqual(s.urls, []);
});

test("views that open together share one search", async () => {
  const open: Array<(response: unknown) => void> = [];
  const s = titleSearch(() => new Promise((resolve) => open.push(resolve)));
  const both = [s.find("series", RINGS, "2022"), s.find("series", RINGS, "2022")];
  for (const reply of open) reply({ ok: true, json: async () => ({ metas }) });
  assert.deepEqual(await Promise.all(both), ["tt7631058", "tt7631058"]);
  assert.equal(s.urls.length, 1);
});

test("a search that never ends is stopped, so a later one can start", async (t: TestContext) => {
  const limit = t.mock.method(AbortSignal, "timeout");
  const s = titleSearch(() => new Promise(() => {}));
  void s.find("series", RINGS, "2022");
  assert.deepEqual(limit.mock.calls[0].arguments, [20_000]);
  assert.equal(s.signals[0], limit.mock.calls[0].result);
});

test("a title Cinemeta does not know is not asked for again at once", async (t: TestContext) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const known: unknown[] = [];
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas: known }) }));
  assert.equal(await s.find("series", RINGS, "2022"), null);
  assert.equal(await s.find("series", RINGS, "2022"), null);
  assert.equal(s.urls.length, 1);
  known.push(...metas);
  t.mock.timers.tick(61_000);
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058");
});

test("a title is known not to be on Cinemeta for as long as it is not asked for again", async (t: TestContext) => {
  t.mock.timers.enable({ apis: ["Date"], now: 5_000_000 });
  const safeFetch = async () => ({ ok: true, json: async () => ({ metas: [] }) });
  const lookup = evaluateModule("src/lib/streams/title-imdb-lookup.ts", {
    ...lookupImports,
    "@/lib/safe-fetch": { safeFetch },
  });
  const isUnknown = (year?: string, type: "movie" | "series" = "movie") =>
    lookup.isUnknownTitle(type, RINGS, year);
  assert.equal(isUnknown("2022"), false, "not asked for yet");
  assert.equal(await lookup.findImdbByTitle("movie", RINGS, "2022"), null);
  assert.equal(isUnknown("Sep 2022"), true);
  assert.equal(isUnknown("2021"), false);
  assert.equal(isUnknown("2022", "series"), false);
  assert.equal(lookup.isUnknownTitle("movie", 7, "2022"), false, "an addon can send a number");
  t.mock.timers.tick(61_000);
  assert.equal(isUnknown("2022"), false);
});

test("no title is searched for while only addons may give metadata", async () => {
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas }) }));
  localStorage.setItem("harbor.settings", JSON.stringify({ addonOnlyMetadata: true }));
  try {
    assert.equal(await s.find("series", RINGS, "2022"), null);
  } finally {
    localStorage.removeItem("harbor.settings");
  }
  assert.deepEqual(s.urls, []);
});

test("a title Harbor knows is still searched for while Cinemeta gives no titles", async () => {
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas }) }));
  localStorage.setItem("harbor.settings", JSON.stringify({ cinemetaEnabled: false }));
  try {
    assert.equal(await s.find("series", RINGS, "2022"), "tt7631058");
  } finally {
    localStorage.removeItem("harbor.settings");
  }
});

test("a failed search gives no id and is tried again next time", async () => {
  const replies = [
    async () => ({ ok: false, json: async () => ({ metas }) }),
    async () => Promise.reject(new Error("offline")),
    async () => ({ ok: true, json: async () => ({ metas: "junk" }) }),
    async () => ({ ok: true, json: async () => ({ metas }) }),
  ];
  const s = titleSearch(() => replies.shift()!());
  for (let i = 0; i < 3; i++) assert.equal(await s.find("series", RINGS, "2022"), null);
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058");
});

test("a search that hangs is given up so the picker can go on", async () => {
  let reply!: (response: unknown) => void;
  const s = titleSearch(() => new Promise((resolve) => (reply = resolve)));
  const result = s.find("series", RINGS, "2022");
  assert.equal(s.timers.size, 1);
  for (const { ms, run } of s.timers.values()) {
    assert.ok(ms <= 5_000);
    run();
  }
  assert.equal(await result, null);
  reply({ ok: true, json: async () => ({ metas }) });
  await flushPromises();
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058", "the late answer still counts");
  assert.equal(s.urls.length, 1);
});

/** The real input of a source search. */
function inputBuilder(plugins = pluginModule) {
  return hookHarness(
    "src/lib/streams/episode-pipeline-input.ts",
    "buildEpisodePipelineInput",
    {
      "@/lib/addons": addonsModule,
      "@/lib/cinemeta": cinemeta,
      "@/lib/playback-history": { readPlayback: () => null },
      "./addon-priority": { resolveAddonRanks: () => null },
      "./anime-identity-core": animeIdentity,
      "./plugins/addon": plugins,
      "./stream-ids": streamIds,
      "./title-imdb-lookup": titleLookup,
    },
    { window: {} },
  );
}

function pipelineInput(imdbId: string | null, addons: Addon[], meta = rings, number = 3) {
  const episode = { season: 1, episode: number };
  return inputBuilder().render({
    meta,
    episode,
    imdbId,
    streamIds: streamIds.buildStreamIds(meta.id, episode, imdbId),
    addons,
    debrids: [],
    settings: DEFAULT,
    strictMode: false,
    filterDisabled: false,
  });
}

test("streams found through a looked-up id go through the usual title checks", () => {
  assert.equal(pipelineInput(null, [imdbStreams]).trust.disabled, true);
  const found = pipelineInput("tt7631058", [imdbStreams]);
  assert.equal(found.trust.disabled, false);
  assert.ok(found.request.ids.includes("tt7631058:1:3"));
  assert.equal(found.request.imdbByTitle, true);
  const own = pipelineInput("tt7631058", [imdbStreams, mxStreams]);
  assert.equal(own.trust.disabled, true, "a title its own addon streams stays unchecked");
  assert.equal(own.request.imdbByTitle, false);
});

test("streams found through the IMDb id an addon names are checked and asked for in the same way", () => {
  const named = pipelineInput("tt7631058", [imdbStreams], { ...rings, imdb_id: "tt7631058" });
  assert.equal(named.trust.disabled, false);
  assert.equal(named.request.imdbByTitle, true);
});

test("such streams are checked and searched with the year that found the title", () => {
  const years = (more: Partial<Meta>, imdbId: string | null = "tt7631058") => {
    const { request, query, trust } = pipelineInput(imdbId, [imdbStreams], {
      ...rings,
      releaseInfo: undefined,
      releaseDate: undefined,
      released: undefined,
      ...more,
    });
    return [request.context.year ?? null, query.year ?? null, trust.expectedYear];
  };
  assert.deepEqual(years({ releaseInfo: "2022-2024" }), [2022, 2022, 2022]);
  assert.deepEqual(years({ releaseInfo: "Sep 2022" }), [2022, 2022, 2022]);
  assert.deepEqual(years({ releaseInfo: "8 episodes, 2022" }), [2022, 2022, 2022]);
  assert.deepEqual(years({ releaseDate: "2022-09-01" }), [2022, 2022, 2022]);
  assert.deepEqual(years({ released: "2022-09-01T00:00:00.000Z" }), [2022, 2022, 2022]);
  assert.deepEqual(years({ name: "Rings (2022)" }), [2022, 2022, 2022]);
  assert.deepEqual(years({}), [null, null, null]);
  assert.deepEqual(years({ releaseDate: "2022-09-01" }, null), [null, null, null], "not looked up");
});

test("a search with a guessed IMDb id says so, but asks as it does with a known one", () => {
  const show: Meta = { id: "tmdb:tv:84773", type: "series", name: RINGS, releaseInfo: "2022" };
  const asked = (meta: Meta, imdbIdVerified?: boolean, imdbId: string | null = "tt7631058") => {
    const episode = { season: 1, episode: 3 };
    const { request } = inputBuilder().render({
      meta,
      episode,
      imdbId,
      imdbIdVerified,
      streamIds: streamIds.buildStreamIds(meta.id, episode, imdbId),
      addons: [imdbStreams],
      debrids: [],
      settings: DEFAULT,
      strictMode: false,
      filterDisabled: false,
    });
    return [request.imdbGuessed, request.imdbByTitle];
  };
  assert.deepEqual(asked(show, false), [true, false]);
  assert.deepEqual(asked(show, true), [false, false]);
  assert.deepEqual(asked(show, undefined), [false, false], "a source saved without the mark");
  assert.deepEqual(asked(rings, false), [false, true], "this one is asked for with both ids");
  assert.deepEqual(asked(show, false, null), [false, false], "nothing was guessed");
});

test("an episode without streams is searched by the title although another one has some", () => {
  const none = pipelineInput("tt7631058", [imdbStreams], partly, 3);
  assert.equal(none.presetStreams, undefined);
  assert.equal(none.request.imdbByTitle, true);
  assert.equal(none.trust.disabled, false);
  const own = pipelineInput("tt7631058", [imdbStreams], partly, 1);
  assert.equal(own.presetStreams.length, 1);
  assert.equal(own.request.imdbByTitle, false);
});

/** The real source search over the real picker cache; gives the IMDb id of every search it ran. */
async function searches(
  addons: Addon[],
  imdbIds: Array<string | null>,
  meta = rings,
  episode?: PlayEpisode,
  early: Record<string, unknown>[] = [],
  verified: boolean[] = [],
) {
  pickerCache.clearPickerCache();
  const ran: Array<string | null> = [];
  const found = { picker: { all: [{}] }, rejected: [], debridErrors: [], raw: { addon: [] } };
  for (const [i, imdbId] of imdbIds.entries()) {
    const h = hookHarness("src/views/play-picker/use-pipeline-result.ts", "usePipelineResult", {
      "@/lib/debrid/registry": { debridAccounts: () => [] },
      "@/lib/picker-cache": pickerCache,
      "@/lib/streams/addons": {},
      "@/lib/streams/plugins": { pluginCacheTokens: () => [] },
      "@/lib/streams/pipeline": {
        runPipeline: async (input: { imdbId: string | null }) => {
          ran.push(input.imdbId);
          return found;
        },
      },
      "@/lib/streams/episode-pipeline-input": { buildEpisodePipelineInput: (input: any) => input },
      "@/lib/streams/stream-ids": streamIds,
      "@/lib/streams/title-imdb-lookup": titleLookup,
      "./picker-utils": { stampAddonOrder() {}, pickerErrorTransport: () => null },
      "./use-own-id-prefetch": {
        useOwnIdPrefetch: (params: Record<string, unknown>) => void early.push(params),
      },
    });
    h.render({
      meta,
      episode,
      imdbId,
      imdbIdVerified: verified[i],
      lookingUp: imdbId === null,
      streamIds: [meta.id],
      addons,
      debrids: [],
      settings: DEFAULT,
    });
    await flushPromises();
  }
  return ran;
}

test("the source search knows whether its title is still being looked up", async () => {
  const early: Record<string, unknown>[] = [];
  const episode = { season: 1, episode: 3 };
  await searches([imdbStreams], [null, "tt7631058"], rings, episode, early);
  assert.deepEqual(
    early.map((params) => params.lookingUp),
    [true, false],
  );
  for (const params of early) {
    assert.deepEqual([params.meta, params.episode, params.addons], [rings, episode, [imdbStreams]]);
    assert.equal(typeof params.configHash, "string");
  }
});

test("a source list from before the title was found is not shown once it is", async () => {
  const opened = [null, null, "tt7631058", "tt7631058"];
  assert.deepEqual(await searches([imdbStreams], opened), [null, "tt7631058"]);
});

test("the list of an episode without streams is renewed although another episode has some", async () => {
  const at = (episode: number) =>
    searches([imdbStreams], [null, "tt7631058"], partly, { season: 1, episode });
  assert.deepEqual(await at(3), [null, "tt7631058"]);
  assert.deepEqual(await at(1), [null]);
});

test("a source list from before the title's IMDb id was named is renewed", async () => {
  const named = { ...rings, imdb_id: "tt7631058" };
  assert.deepEqual(await searches([imdbStreams], [null, "tt7631058"], named), [null, "tt7631058"]);
});

test("a film and a series with the same id keep source lists of their own", () => {
  const result = { picker: { all: [{}] }, rejected: [], raw: { addon: [], library: [] } } as any;
  const film: Meta = { ...rings, id: "mx:1", type: "movie" };
  const series: Meta = { ...film, type: "series" };
  try {
    pickerCache.setPickerCache(film, undefined, result, "hash");
    assert.equal(pickerCache.getPickerCache(series, undefined, "hash"), null);
    assert.equal(pickerCache.peekPickerCache(series), null);
    assert.equal(pickerCache.pickerCacheMatches(film), true);
  } finally {
    pickerCache.clearPickerCache();
  }
});

test("a source list found through the title is kept when a later lookup fails", async () => {
  assert.deepEqual(await searches([imdbStreams], ["tt7631058", null]), ["tt7631058"]);
});

test("the source list of a title Harbor knows is renewed as well once its IMDb id is there", async () => {
  const show: Meta = { id: "tmdb:tv:84773", type: "series", name: RINGS };
  const opened = [null, "tt7631058", null, "tt7631058"];
  assert.deepEqual(await searches([imdbStreams], opened, show), [null, "tt7631058"]);
});

test("a title its own addon streams keeps its source list whatever its IMDb id", async () => {
  assert.deepEqual(await searches([imdbStreams, mxStreams], [null, "tt7631058"]), [null]);
});

const anyId = {
  manifest: { id: "any", name: "Any", resources: ["stream"], types: ["series"] },
  transportUrl: "https://any.example/manifest.json",
} as unknown as Addon;

test("an addon that takes any id is still asked with the title's own one", async () => {
  const asked = async (imdbByTitle: boolean) => {
    const original = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      const streams = [{ name: "1080p", url: `https://cdn.example/${urls.length}` }];
      return new Response(JSON.stringify({ streams }));
    }) as typeof fetch;
    try {
      const ids = [`${rings.id}:1:3`, "tt7631058:1:3"];
      const request = { type: "series", ids, imdbByTitle };
      await fetchAddonStreams([anyId, imdbStreams], request, new AbortController().signal);
    } finally {
      globalThis.fetch = original;
    }
    return urls.sort();
  };
  const byImdb = [
    "https://any.example/stream/series/tt7631058:1:3.json",
    "https://streams.example/stream/series/tt7631058:1:3.json",
  ];
  assert.deepEqual(await asked(false), byImdb);
  assert.deepEqual(await asked(true), [
    `https://any.example/stream/series/${rings.id}:1:3.json`,
    ...byImdb,
  ]);
});

/** Runs one stream request over scripted answers; `late` names the id that answers last. */
async function streamsFor(
  addon: Addon,
  request: Parameters<typeof fetchAddonStreams>[1],
  streamsOf: (url: string) => unknown[],
  late?: string,
) {
  const original = globalThis.fetch;
  const urls: string[] = [];
  let answered!: () => void;
  const first = new Promise<void>((resolve) => (answered = resolve));
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    if (late && url.includes(late)) await first;
    else setTimeout(answered, 20);
    return new Response(JSON.stringify({ streams: streamsOf(url) }));
  }) as typeof fetch;
  try {
    const streams = await fetchAddonStreams([addon], request, new AbortController().signal);
    return { urls: urls.sort(), streams };
  } finally {
    globalThis.fetch = original;
  }
}

const bothIds = {
  type: "series",
  ids: [`${rings.id}:1:3`, "tt7631058:1:3"],
  imdbByTitle: true,
};

test("only the streams that came for the looked-up id are marked for the title checks", async () => {
  const addon = { ...anyId, transportUrl: "https://marks.example/manifest.json" } as Addon;
  const streamsOf = (url: string) => [{ name: url.includes("tt7631058") ? "imdb" : "own", url }];
  const marks = async (request: typeof bothIds) => {
    const { streams } = await streamsFor(addon, request, streamsOf);
    return Object.fromEntries(streams.map((s) => [s.name, s.imdbByTitle]));
  };
  assert.deepEqual(await marks(bothIds), { own: undefined, imdb: true });
  assert.deepEqual(await marks({ ...bothIds, imdbByTitle: false }), { imdb: undefined });
  const guessed = { ...bothIds, imdbByTitle: false, imdbGuessed: true };
  assert.deepEqual(await marks(guessed), { imdb: true }, "asked with one id as usual");
  const own = { ...guessed, ids: [guessed.ids[0]] };
  assert.deepEqual(await marks(own), { own: undefined });
});

test("a search says how long the title's own id is still being asked for", async () => {
  const states = async (request: typeof bothIds, late: string) => {
    const host = `own-${late.length}-${request.imdbByTitle}`;
    const addon = { ...anyId, transportUrl: `https://${host}.example/manifest.json` } as Addon;
    const seen: unknown[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes(late)) await new Promise((resolve) => setTimeout(resolve, 30));
      return new Response(JSON.stringify({ streams: [{ name: "1080p", url: String(input) }] }));
    }) as typeof fetch;
    try {
      const { signal } = new AbortController();
      await fetchAddonStreams([addon], request, signal, undefined, (p) => seen.push(p.ownPending));
    } finally {
      globalThis.fetch = original;
    }
    return seen;
  };
  assert.deepEqual(await states(bothIds, rings.id), [true, true, false]);
  assert.deepEqual(await states(bothIds, "tt7631058"), [true, false, false]);
  const ownOnly = { ...bothIds, ids: [bothIds.ids[0]], imdbByTitle: false };
  assert.deepEqual(await states(ownOnly, rings.id), [false, false], "nothing stands in for it");
});

test("a stream that comes for the title's own id as well is not marked", async () => {
  for (const [i, late] of [rings.id, "tt7631058"].entries()) {
    const addon = { ...anyId, transportUrl: `https://same${i}.example/manifest.json` } as Addon;
    const same = () => [{ name: "1080p", url: "https://cdn.example/same" }];
    const { streams } = await streamsFor(addon, bothIds, same, late);
    assert.deepEqual(
      streams.map((s) => s.imdbByTitle),
      [undefined],
      `${late} answers last`,
    );
  }
});

test("the streams of a retry are marked by the id that brought them", async () => {
  const marks = async (host: string, ids: string[]) => {
    const addon = {
      manifest: { ...anyId.manifest, id: host, idPrefixes: ["tt", "vid:"] },
      transportUrl: `https://${host}.example/manifest.json`,
    } as unknown as Addon;
    const last = ids[ids.length - 1];
    const streamsOf = (url: string) => (url.includes(last) ? [{ name: "1080p", url }] : []);
    const { streams } = await streamsFor(addon, { ...bothIds, ids }, streamsOf);
    return streams.map((s) => s.imdbByTitle);
  };
  assert.deepEqual(await marks("retry-own", ["tt7631058:1:3", "vid:1", "vid:2"]), [undefined]);
  const twoImdbIds = ["vid:1", "tt7631058:1:3", "tt1111111:2:4"];
  assert.deepEqual(await marks("retry-imdb", twoImdbIds), [true]);
});

test("an addon with types of its own is asked with the title's own id as well", async () => {
  const at = (host: string) =>
    ({
      manifest: { id: host, name: host, resources: ["stream"], types: ["anime"] },
      transportUrl: `https://${host}.example/manifest.json`,
    }) as unknown as Addon;
  const streamsOf = (url: string) => [{ name: url.includes("tt7631058") ? "imdb" : "own", url }];
  const both = await streamsFor(at("own-types"), bothIds, streamsOf);
  assert.deepEqual(both.urls, [
    `https://own-types.example/stream/anime/${rings.id}:1:3.json`,
    "https://own-types.example/stream/anime/tt7631058:1:3.json",
  ]);
  assert.deepEqual(Object.fromEntries(both.streams.map((s) => [s.name, s.imdbByTitle])), {
    own: undefined,
    imdb: true,
  });
  const one = await streamsFor(at("one-id"), { ...bothIds, imdbByTitle: false }, streamsOf);
  assert.deepEqual(one.urls, ["https://one-id.example/stream/anime/tt7631058:1:3.json"]);
});

test("an own id that starts like an IMDb one does not take the place of the IMDb id", async () => {
  const original = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return new Response("", { status: 404 });
  }) as typeof fetch;
  try {
    const request = { type: "series", ids: ["ttv:5:1:3", "tt7631058:1:3"], imdbByTitle: true };
    await fetchAddonStreams([imdbStreams], request, new AbortController().signal);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(urls.sort(), [
    "https://streams.example/stream/series/tt7631058:1:3.json",
    "https://streams.example/stream/series/ttv:5:1:3.json",
  ]);
});

test("an addon asked with both ids only counts as failed when neither brought streams", async () => {
  const own = `${rings.id}:1:3`;
  const ownTypes = {
    manifest: { ...anyId.manifest, id: "own-types-failing", types: ["anime"] },
    transportUrl: "https://own-types-failing.example/manifest.json",
  } as unknown as Addon;
  const search = async (addon: Addon, failing: string, other: unknown[], failsLast: boolean) => {
    const original = globalThis.fetch;
    let answered!: () => void;
    const first = new Promise<void>((resolve) => (answered = resolve));
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const fails = String(input).includes(failing);
      if (fails === failsLast) await first;
      else setTimeout(answered, 20);
      return fails
        ? new Response("", { status: 500 })
        : new Response(JSON.stringify({ streams: other }));
    }) as typeof fetch;
    let failures: unknown;
    try {
      await fetchAddonStreams(
        [addon],
        { type: "series", ids: [own, "tt7631058:1:3"], imdbByTitle: true },
        new AbortController().signal,
        undefined,
        (progress) => (failures = progress.failures?.map((failure) => failure.id)),
      );
    } finally {
      globalThis.fetch = original;
    }
    return [failures, addonIssues(addonIssueKey(addon.transportUrl))?.stream];
  };
  const streams = [{ name: "1080p", url: "https://cdn.example/1" }];
  for (const addon of [anyId, ownTypes]) {
    const { id } = addon.manifest;
    for (const failing of [own, "tt7631058"]) {
      for (const last of [false, true]) {
        const label = `${id}: ${failing} fails ${last ? "last" : "first"}`;
        const brought = await search(addon, failing, streams, last);
        assert.deepEqual(brought, [undefined, undefined], label);
        assert.deepEqual(await search(addon, failing, [], last), [[id], "http:500"], label);
      }
    }
  }
});

test("an id the addon does not know is no failure when it answered the other one", async () => {
  const own = `${rings.id}:1:3`;
  const search = async (ownStatus: number, imdbStatus: number, ownLast: boolean) => {
    const original = globalThis.fetch;
    let answered!: () => void;
    const first = new Promise<void>((resolve) => (answered = resolve));
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const isOwn = String(input).includes(own);
      if (isOwn === ownLast) await first;
      else setTimeout(answered, 20);
      const status = isOwn ? ownStatus : imdbStatus;
      return new Response(status === 200 ? JSON.stringify({ streams: [] }) : "", { status });
    }) as typeof fetch;
    let codes: unknown;
    try {
      await fetchAddonStreams(
        [anyId],
        { type: "series", ids: [own, "tt7631058:1:3"], imdbByTitle: true },
        new AbortController().signal,
        undefined,
        (progress) => (codes = progress.failures?.map((failure) => failure.code)),
      );
    } finally {
      globalThis.fetch = original;
    }
    return [codes, addonIssues(addonIssueKey(anyId.transportUrl))?.stream];
  };
  for (const ownLast of [false, true]) {
    assert.deepEqual(await search(404, 200, ownLast), [undefined, undefined]);
    assert.deepEqual(await search(200, 404, ownLast), [undefined, undefined]);
    assert.deepEqual(await search(404, 500, ownLast), [["http:500"], "http:500"]);
    assert.deepEqual(await search(500, 404, ownLast), [["http:500"], "http:500"]);
    assert.deepEqual(await search(404, 404, ownLast), [["http:404"], "http:404"]);
  }
});

test("an addon that brought streams loses its old failure even when the search is then cancelled", async () => {
  const key = addonIssueKey(anyId.transportUrl);
  recordAddonResult(key, "stream", "http:503");
  const original = globalThis.fetch;
  const search = new AbortController();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("tt7631058"))
      return new Promise((_, reject) => init?.signal?.addEventListener("abort", reject));
    const streams = [{ name: "1080p", url: "https://cdn.example/1" }];
    return new Response(JSON.stringify({ streams }));
  }) as typeof fetch;
  try {
    const request = {
      type: "series",
      ids: [`${rings.id}:1:3`, "tt7631058:1:3"],
      imdbByTitle: true,
    };
    const stop = () => search.abort();
    await fetchAddonStreams([anyId], request, search.signal, stop).catch(() => {});
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(search.signal.aborted, true);
  assert.equal(addonIssues(key)?.stream, undefined);
});

test("a cancelled search says nothing about the addon it was asking", async () => {
  const slow = { ...anyId, transportUrl: "https://slow.example/manifest.json" } as Addon;
  const original = globalThis.fetch;
  const failWith = async (cancel: boolean) => {
    const search = new AbortController();
    globalThis.fetch = (async () => {
      if (cancel) search.abort();
      return new Response("", { status: 500 });
    }) as typeof fetch;
    const request = { type: "series", ids: ["tt7631058:1:3"] };
    await fetchAddonStreams([slow], request, search.signal).catch(() => {});
    await flushPromises();
    return addonIssues(addonIssueKey(slow.transportUrl))?.stream;
  };
  try {
    assert.equal(await failWith(true), undefined);
    assert.equal(await failWith(false), "http:500");
  } finally {
    globalThis.fetch = original;
  }
});

test("a failure that arrives together with the cancelling is not held against the addon", async () => {
  const late = { ...anyId, transportUrl: "https://late.example/manifest.json" } as Addon;
  const original = globalThis.fetch;
  const failWith = async (cancel: boolean) => {
    let cancelled = false;
    const { signal } = new AbortController();
    // Cancelled after the answer was taken, so nothing rejects any more.
    Object.defineProperty(signal, "aborted", { get: () => cancelled });
    globalThis.fetch = (async () => {
      cancelled = cancel;
      return new Response("", { status: 500 });
    }) as typeof fetch;
    let failures: unknown;
    const request = { type: "series", ids: ["tt7631058:1:3"] };
    await fetchAddonStreams([late], request, signal, undefined, (progress) => {
      failures = progress.failures;
    });
    return [failures, addonIssues(addonIssueKey(late.transportUrl))?.stream];
  };
  try {
    assert.deepEqual(await failWith(true), [undefined, undefined]);
    assert.equal((await failWith(false))[1], "http:500");
  } finally {
    globalThis.fetch = original;
  }
});

test("an addon that writes its id prefix as text does not stop the search of the others", async () => {
  const text = {
    manifest: { ...anyId.manifest, id: "text", idPrefixes: "mx:" },
    transportUrl: "https://text.example/manifest.json",
  } as unknown as Addon;
  const entry = {
    manifest: {
      ...anyId.manifest,
      id: "entry",
      resources: [{ name: "stream", types: ["series"], idPrefixes: "mx:" }],
    },
    transportUrl: "https://entry.example/manifest.json",
  } as unknown as Addon;
  const original = globalThis.fetch;
  const asked = async (id: string) => {
    const hosts: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      hosts.push(new URL(String(input)).hostname);
      return new Response(JSON.stringify({ streams: [] }));
    }) as typeof fetch;
    try {
      const request = { type: "series", ids: [id] };
      await fetchAddonStreams([imdbStreams, text, entry], request, new AbortController().signal);
    } finally {
      globalThis.fetch = original;
    }
    return hosts.sort();
  };
  assert.deepEqual(await asked("tt7631058:1:3"), ["streams.example"]);
  assert.deepEqual(await asked("mx:507:1:3"), ["entry.example", "text.example"]);
  for (const addon of [text, entry]) {
    assert.equal(addonsModule.addonAccepts(addon, "stream", "series", "mx:1"), true);
    assert.equal(addonsModule.addonAccepts(addon, "stream", "series", "tt1"), false);
  }
});

test("an addon asked with both ids tries the title's other ids only once", async () => {
  // An address of its own, since a search cancelled just before can still be joined.
  const addon = { ...anyId, transportUrl: "https://once.example/manifest.json" } as Addon;
  const other = `${rings.id}:1:3`;
  const original = globalThis.fetch;
  const urls: string[] = [];
  let finish!: () => void;
  const firstDone = new Promise<void>((resolve) => (finish = resolve));
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    // Answers once the first id is through with its retry, so the two cannot share one request.
    if (url.includes("tt7631058")) await firstDone;
    return new Response(JSON.stringify({ streams: [] }));
  }) as typeof fetch;
  try {
    const request = { type: "series", ids: ["vid:1", other, "tt7631058:1:3"], imdbByTitle: true };
    await fetchAddonStreams(
      [addon],
      request,
      new AbortController().signal,
      undefined,
      (progress) => {
        if (progress.settled > 0) finish();
      },
    );
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(
    urls.filter((url) => url.includes(other)),
    [`https://once.example/stream/series/${other}.json`],
  );
});

/** Opens a title whose name lookup is still open and then searches it, over scripted addon answers. */
function opening(
  host: string,
  reply: (url: string) => Response | Promise<Response>,
  plugins = pluginModule,
  lookup: Partial<typeof titleLookup> = {},
) {
  const at = (addon: Addon, name: string) =>
    ({
      manifest: { ...addon.manifest, id: `${host}-${name}` },
      transportUrl: `https://${name}.${host}.example/manifest.json`,
    }) as Addon;
  const addons = [at(imdbStreams, "imdb"), at(anyId, "any")];
  const urls: string[] = [];
  const signals: AbortSignal[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(new URL(String(input)).href.replace(`.${host}.example/stream/series`, ""));
    signals.push(init!.signal!);
    return reply(String(input));
  }) as typeof fetch;
  const buildEpisodePipelineInput = (params: unknown) => inputBuilder(plugins).render(params);
  const known = { built: 0, ids: Promise.resolve() };
  const h = hookHarness("src/views/play-picker/use-own-id-prefetch.ts", "useOwnIdPrefetch", {
    "@/lib/cinemeta": cinemeta,
    "@/lib/picker-cache": pickerCache,
    "@/lib/streams/addons": { fetchAddonStreams },
    "@/lib/streams/anime-identity": {
      buildStreamIdsWithIdentity: async (
        id: string,
        episode: PlayEpisode,
        imdbId: string | null,
        defaultVideoId?: string,
      ) => {
        known.built++;
        await known.ids;
        return streamIds.buildStreamIds(id, episode, imdbId, defaultVideoId);
      },
    },
    "@/lib/streams/episode-pipeline-input": { buildEpisodePipelineInput },
    "@/lib/streams/prefetch-request": prefetchModule,
    "@/lib/streams/plugins/addon": pluginModule,
    "@/lib/streams/title-imdb-lookup": { ...titleLookup, ...lookup },
  });
  const episode = { season: 1, episode: 3 };
  const settings = { ...DEFAULT, addonTimeoutSec: 20 };
  const params = { meta: rings, episode, addons, settings, configHash: "hash" };
  const wait = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return [...urls];
  };
  return {
    urls,
    signals,
    addons,
    known,
    /** Shows the title while its lookup is open or after it has answered. */
    show: async (lookingUp: boolean, other: Record<string, unknown> = {}) => {
      h.render({ ...params, ...other, lookingUp });
      return wait();
    },
    leave: () => h.unmount(),
    search: async (imdbId: string | null) => {
      const input = buildEpisodePipelineInput({
        ...params,
        imdbId,
        streamIds: streamIds.buildStreamIds(rings.id, episode, imdbId),
        debrids: [],
        strictMode: false,
        filterDisabled: false,
      });
      const { request, addonTimeoutMs, addonRanks, forcedAddonBases } = input;
      const { signal } = new AbortController();
      return fetchAddonStreams(
        input.addons,
        request,
        signal,
        undefined,
        undefined,
        addonTimeoutMs,
        addonRanks,
        forcedAddonBases,
      );
    },
    close: () => {
      h.unmount();
      globalThis.fetch = original;
    },
  };
}

const withStreams = (url: string) => Response.json({ streams: [{ name: "1080p", url }] });
const ownRequest = `https://any/${rings.id}:1:3.json`;
const imdbRequests = ["https://any/tt7631058:1:3.json", "https://imdb/tt7631058:1:3.json"];

test("an addon that takes any id is asked while the title is looked up and not again after it", async () => {
  const answers = {
    "with-streams": withStreams,
    "without-any": () => Response.json({ streams: [] }),
  };
  for (const [host, reply] of Object.entries(answers)) {
    for (const imdbId of ["tt7631058", null]) {
      const title = opening(`${host}-${imdbId}`, reply);
      try {
        assert.deepEqual(await title.show(false), [], "before the lookup starts");
        assert.deepEqual(await title.show(true), [ownRequest], host);
        await title.show(false);
        const streams = await title.search(imdbId);
        const expected = imdbId ? [ownRequest, ...imdbRequests] : [ownRequest];
        assert.deepEqual(title.urls.sort(), expected.sort(), `${host} ${imdbId}`);
        assert.equal(streams.length, reply === withStreams ? expected.length : 0);
      } finally {
        title.close();
      }
    }
  }
});

test("a listed title with a TMDB id is not asked for early, as its search needs the IMDb id", async () => {
  const title = opening("listed-tmdb", withStreams);
  try {
    const meta = { id: "tmdb:tv:84773", type: "series", name: "The Rings of Power" };
    assert.deepEqual(await title.show(true, { meta }), []);
  } finally {
    title.close();
  }
});

test("a search that starts before the early answer is there waits for that one", async () => {
  let answer!: () => void;
  const ready = new Promise<void>((resolve) => (answer = resolve));
  const title = opening("still-asking", async (url) => {
    if (url.includes(rings.id)) await ready;
    return withStreams(url);
  });
  try {
    await title.show(true);
    await title.show(false);
    const search = title.search("tt7631058");
    setTimeout(answer, 20);
    assert.equal((await search).length, 3);
    assert.equal(title.urls.filter((url) => url === ownRequest).length, 1);
  } finally {
    title.close();
  }
});

test("an addon that failed early is asked again by the search", async () => {
  let fails = true;
  const title = opening("fails-first", (url) =>
    fails ? new Response("", { status: 500 }) : withStreams(url),
  );
  try {
    await title.show(true);
    await title.show(false);
    fails = false;
    assert.equal((await title.search("tt7631058")).length, 3);
    assert.equal(title.urls.filter((url) => url === ownRequest).length, 2);
  } finally {
    title.close();
  }
});

test("an empty answer prepared for the next episode is asked for again", async () => {
  const title = opening("next-episode", () => Response.json({ streams: [] }));
  const request = { type: "series", ids: [`${rings.id}:1:4`] } as Parameters<
    typeof fetchAddonStreams
  >[1];
  const { signal } = new AbortController();
  const ask = (prefetch: boolean) =>
    fetchAddonStreams(
      title.addons,
      request,
      signal,
      undefined,
      undefined,
      5000,
      null,
      [],
      prefetch,
    );
  try {
    await ask(true);
    await ask(false);
    assert.equal(title.urls.length, 2);
  } finally {
    title.close();
  }
});

test("no addon is asked early without a lookup or for a title whose stored list holds its IMDb id", async () => {
  const title = opening("nothing-early", withStreams);
  const result = { picker: { all: [{}] }, rejected: [], raw: { addon: [], library: [] } } as any;
  const at = { season: 1, episode: 3 };
  try {
    assert.deepEqual(await title.show(false), []);
    assert.deepEqual(await title.show(true, { addons: null, configHash: "none" }), []);
    assert.equal(title.known.built, 0, "nothing is prepared before the addons are known");
    const store = (hash: string, complete: boolean, imdbId?: string) =>
      pickerCache.setPickerCache(rings, at, result, hash, complete, undefined, imdbId);
    store("stored", true, "tt7631058");
    assert.deepEqual(await title.show(true, { configHash: "stored" }), []);
    store("partly", false, "tt7631058");
    assert.deepEqual(await title.show(true, { configHash: "partly" }), [ownRequest]);
  } finally {
    pickerCache.clearPickerCache();
    title.close();
  }
});

test("a stored list from before the title was found does not keep addons from being asked early", async () => {
  const title = opening("stored-before", withStreams);
  const result = { picker: { all: [{}] }, rejected: [], raw: { addon: [], library: [] } } as any;
  try {
    pickerCache.setPickerCache(rings, { season: 1, episode: 3 }, result, "hash", true);
    assert.deepEqual(await title.show(true), [ownRequest]);
  } finally {
    pickerCache.clearPickerCache();
    title.close();
  }
});

test("a stored list is enough for a title that Cinemeta was just found not to know", async () => {
  const asked: unknown[][] = [];
  let isUnknown = true;
  const title = opening("no-match", withStreams, pluginModule, {
    isUnknownTitle: (...args) => (asked.push(args), isUnknown),
  });
  const result = { picker: { all: [{}] }, rejected: [], raw: { addon: [], library: [] } } as any;
  const at = { season: 1, episode: 3 };
  try {
    pickerCache.setPickerCache(rings, at, result, "hash", true);
    assert.deepEqual(await title.show(true), []);
    assert.deepEqual(asked, [["series", RINGS, "2022"]]);
    await title.show(false);
    const dated = { ...rings, releaseInfo: "Ended", released: "2022-09-01" };
    await title.show(true, { meta: dated });
    assert.deepEqual(asked.at(-1), ["series", RINGS, "2022-09-01"]);
    await title.show(false);
    isUnknown = false;
    assert.deepEqual(await title.show(true), [ownRequest], "the lookup may find it this time");
    await title.show(false);
    isUnknown = true;
    pickerCache.setPickerCache(rings, at, result, "hash", false);
    const { built } = title.known;
    await title.show(true, { addons: [...title.addons] });
    assert.equal(title.known.built, built + 1, "a list that is not complete");
  } finally {
    pickerCache.clearPickerCache();
    title.close();
  }
});

test("going to another episode while the title is looked up stops the requests for this one", async () => {
  for (const other of [
    { season: 1, episode: 4 },
    { season: 2, episode: 3 },
  ]) {
    const title = opening(`moves-on-${other.season}`, () => new Promise<Response>(() => {}));
    try {
      await title.show(true);
      assert.deepEqual(
        title.signals.map((signal) => signal.aborted),
        [false],
      );
      await title.show(true, { episode: other });
      assert.deepEqual(
        title.signals.map((signal) => signal.aborted),
        [true, false],
      );
    } finally {
      title.close();
    }
  }
});

test("plugins are not asked early, since they get the IMDb id together with the title", async () => {
  const title = opening("plugin-early", withStreams);
  const plugin = {
    manifest: { ...anyId.manifest, id: "early-plugin" },
    transportUrl: `${pluginModule.PLUGIN_ADDON_PREFIX}early`,
  };
  let looked = 0;
  try {
    const addons = [plugin, ...title.addons].map((addon) =>
      Object.defineProperty({ ...addon }, "manifest", {
        get: () => {
          if (addon === plugin) looked++;
          return addon.manifest;
        },
      }),
    );
    assert.deepEqual(await title.show(true, { addons }), [ownRequest]);
    assert.equal(looked, 0, "no id is even picked for the plugin");
  } finally {
    title.close();
  }
});

test("the plugin a title names is not asked early either", async () => {
  const plugin = {
    manifest: { ...anyId.manifest, id: "named-plugin" },
    transportUrl: `${pluginModule.PLUGIN_ADDON_PREFIX}named`,
  } as Addon;
  let resolved = 0;
  const title = opening("plugin-named", withStreams, {
    ...pluginModule,
    pluginAddonById: () => {
      resolved++;
      return plugin;
    },
  });
  try {
    const meta = { ...rings, addonOrigin: { id: "named", name: "Named" } };
    assert.deepEqual(await title.show(true, { meta }), [ownRequest]);
    assert.equal(resolved, 0);
  } finally {
    title.close();
  }
});

test("an episode with an IMDb id of its own is asked early by the title's own id only", async () => {
  const title = opening("mapped-episode", withStreams);
  const at = { imdbId: "tt7631058", imdbSeason: 1, imdbEpisode: 3 };
  try {
    const episode = { season: 1, episode: 3, ...at };
    assert.deepEqual(await title.show(true, { episode }), [ownRequest]);
  } finally {
    title.close();
  }
});

test("an addon that does not know the title's own id is not held to have failed early", async () => {
  const title = opening("early-404", () => new Response("", { status: 404 }));
  const issues = () => addonIssues(addonIssueKey(title.addons[1].transportUrl));
  try {
    assert.deepEqual(await title.show(true), [ownRequest]);
    assert.equal(issues()?.stream, undefined);
    await title.show(false);
    await title.search("tt7631058");
    assert.equal(issues()?.stream, "http:404", "the search itself says it");
  } finally {
    title.close();
  }
});

test("an answer prepared with adult content is not used without it, nor the other way round", async () => {
  const before = adultFilter.adultContentHidden();
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    return Response.json({ streams: url.includes("/adult/") ? [{ name: "Adult", url }] : [] });
  }) as typeof fetch;
  const ask = async (addon: Addon, hidden: boolean, prefetch: boolean | "keep-empty") => {
    adultFilter.setActiveAdultFilter(hidden);
    const { signal } = new AbortController();
    const request = { type: "series", ids: ["mx:1:1:1"] } as Parameters<
      typeof fetchAddonStreams
    >[1];
    const none = undefined;
    const streams = await fetchAddonStreams(
      [addon],
      request,
      signal,
      none,
      none,
      5000,
      null,
      [],
      prefetch,
    );
    return streams.map((s) => s.name);
  };
  try {
    for (const hiddenFirst of [false, true]) {
      const addon = {
        manifest: { ...anyId.manifest, types: ["series", "adult"] },
        transportUrl: `https://mixed-${hiddenFirst}.example/manifest.json`,
      } as Addon;
      const seen = (hidden: boolean) => (hidden ? [] : ["Adult"]);
      assert.deepEqual(await ask(addon, hiddenFirst, "keep-empty"), seen(hiddenFirst));
      assert.deepEqual(await ask(addon, !hiddenFirst, false), seen(!hiddenFirst));
    }
  } finally {
    adultFilter.setActiveAdultFilter(before);
    globalThis.fetch = original;
  }
});

test("a title that is left before its own id is known asks no addon", async () => {
  const title = opening("left-before-id", withStreams);
  let ready!: () => void;
  title.known.ids = new Promise((resolve) => (ready = resolve));
  try {
    assert.deepEqual(await title.show(true), []);
    title.leave();
    ready();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(title.urls, []);
  } finally {
    title.close();
  }
});

test("an addon list that changes during the lookup does not ask an addon twice", async () => {
  const title = opening("list-changes", () => new Promise<Response>(() => {}));
  try {
    assert.deepEqual(await title.show(true), [ownRequest]);
    assert.deepEqual(await title.show(true, { addons: [...title.addons] }), [ownRequest]);
    assert.equal(title.signals[0].aborted, false);
  } finally {
    title.close();
  }
});

test("the title that opens after another one hands its early answer over too", async () => {
  const title = opening("second-title", () => new Promise<Response>(() => {}));
  const other = { ...rings, id: "mx:9:other", name: "Other" };
  try {
    await title.show(true, { meta: other });
    await title.show(true);
    await title.show(false);
    assert.deepEqual(
      title.signals.map((signal) => signal.aborted),
      [true, false],
    );
  } finally {
    title.close();
  }
});

test("a title that is left stops what was asked early, another one starts its own", async () => {
  const title = opening("left-early", () => new Promise<Response>(() => {}));
  try {
    await title.show(true);
    const other = { ...rings, id: "mx:9:other", name: "Other" };
    assert.deepEqual(await title.show(true, { meta: other }), [
      ownRequest,
      "https://any/mx:9:other:1:3.json",
    ]);
    assert.deepEqual(
      title.signals.map((signal) => signal.aborted),
      [true, false],
      "at once, as nobody takes the answer over",
    );
    title.leave();
    await flushPromises();
    assert.equal(title.signals[1].aborted, true);
  } finally {
    title.close();
  }
});

test("the name of a title from an adult addon is not searched for although Harbor knows its id", async () => {
  const listing = {
    manifest: {
      id: "mx-streams",
      name: "MX",
      resources: ["catalog"],
      behaviorHints: { adult: true },
    },
    transportUrl: "https://mx.example/manifest.json",
  } as unknown as Addon;
  const film: Meta = { ...rings, id: "tmdb:movie:5", type: "movie", name: "Dune" };
  const joins = imdbHook();
  joins.render(film, { addons: [imdbStreams] });
  await flushPromises();
  joins.render(film, { addons: [imdbStreams, listing] });
  await joins.answer("tt1160419");
  const left = joins.render(film, { addons: [imdbStreams, listing] });
  assert.deepEqual([left.id, left.settled], [null, true], "also when that addon joins later");
  const h = imdbHook();
  assert.equal(h.render(film, { addons: null }).settled, false);
  await flushPromises();
  assert.deepEqual(h.asked, [], "it waits until it knows the addons");
  h.render(film, { addons: [imdbStreams, listing] });
  await flushPromises();
  assert.deepEqual(h.asked, []);
  assert.equal(h.render(film, { addons: [imdbStreams, listing] }).settled, true);
  const other = imdbHook();
  other.render(film, { addons: null });
  other.render(film, { addons: [imdbStreams] });
  await flushPromises();
  assert.equal(other.asked.length, 1);
  const known = imdbHook();
  known.render({ ...film, addonOrigin: undefined }, { addons: null });
  await flushPromises();
  assert.equal(known.asked.length, 1, "without an addon there is nothing to wait for");
});

test("a title that waits for the addons is held until its lookup answers, so it is searched once", async () => {
  const film: Meta = { ...rings, id: "tmdb:movie:5", type: "movie", name: "Dune" };
  const h = imdbHook();
  h.render(film, { addons: null });
  await flushPromises();
  assert.deepEqual(h.render(film, { addons: null }), searching);
  assert.deepEqual(h.render(film, { addons: [imdbStreams] }), searching);
  await flushPromises();
  assert.deepEqual(h.render(film, { addons: [imdbStreams] }), searching);
  await h.answer("tt1160419");
  assert.deepEqual(h.render(film, { addons: [imdbStreams] }), matched("tt1160419"));
  h.render(film, { addons: null });
  await flushPromises();
  assert.equal(h.render(film, { addons: null }).id, "tt1160419", "a found id stays");
  const byTmdb = imdbHook("tt15239678");
  byTmdb.render(film, { addons: null });
  await flushPromises();
  assert.equal(byTmdb.render(film, { addons: null }).id, "tt15239678", "TMDB needs no addons");
});

test("the name of an adult title is not searched for, also before the addons are known", async () => {
  const film: Meta = { id: "tmdb:movie:1", type: "movie", name: "Dune", adult: true };
  for (const addons of [null, [imdbStreams]]) {
    const h = imdbHook();
    h.render(film, { addons });
    await flushPromises();
    assert.deepEqual(h.asked, []);
  }
});

test("a view without addons has no use for a guess, so it searches for no name", async () => {
  const film: Meta = { id: "tmdb:movie:1", type: "movie", name: "Dune", releaseInfo: "2021" };
  const h = imdbHook();
  h.render(film, {});
  await flushPromises();
  assert.deepEqual([h.asked, h.render(film, {}).settled], [[], true]);
});

test("a title Harbor knows is searched with the year of its date as well", async () => {
  const h = imdbHook();
  h.render({ id: "tmdb:movie:1", type: "movie", name: "Dune", released: "2021-10-22" });
  await flushPromises();
  assert.deepEqual(h.asked, [["movie", "Dune", "2021-10-22", true]]);
});

test("a source list is renewed when its title's IMDb id is a guess no more, or one again", async () => {
  const show: Meta = { id: "tmdb:tv:84773", type: "series", name: RINGS };
  const id = "tt7631058";
  const opened = [id, id, id, id];
  const ran = await searches(
    [imdbStreams],
    opened,
    show,
    undefined,
    [],
    [false, false, true, false],
  );
  assert.deepEqual(ran, [id, id, id]);
});
