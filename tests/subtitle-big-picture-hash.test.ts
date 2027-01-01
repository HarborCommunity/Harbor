import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { JSDOM } from "jsdom";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import * as contextStore from "../src/components/player/subtitle-menu/subtitle-context-store";
import * as searchQuery from "../src/lib/subtitles/search-query";
import * as language from "../src/lib/subtitles/language";
import * as providerLabel from "../src/lib/subtitles/provider-label";
import * as resultRows from "../src/lib/subtitles/result-rows";
import { deduplicateAndRankSubtitleResults, type SearchOptions } from "../src/lib/subtitles/search";
import type { SubResult, SubSearchQuery } from "../src/lib/subtitles/types";

type Call = {
  query: SubSearchQuery;
  opts: SearchOptions;
  resolve: (rows: SubResult[]) => void;
};

const settings = {
  subProvidersEnabled: {},
  preferredSubLangs: ["English"],
  wyzieApiKey: "",
  subdlApiKey: "",
  subsourceApiKey: "",
};

const home = { imdbId: "tt100", type: "movie" as const, title: "Movie" };
const playing: contextStore.SubtitleContentContext = {
  candidateIds: ["tt100"],
  stremioId: "tt100",
  filename: "Movie.2024.1080p.WEB-DL-GROUP.mkv",
  videoHash: null,
  videoSize: null,
};
const hashed = { ...playing, videoHash: "0123456789abcdef", videoSize: 700_000_000 };

let titleLookup: Promise<unknown[]> = Promise.resolve([]);
let addonList: Promise<unknown[]> = Promise.resolve([]);

function row(id: string, lang = "en"): SubResult {
  return { id, url: `https://subs.test/${id}.srt`, lang, source: "addon", title: id };
}

async function panel(
  target: object = home,
  context = playing,
  filters: object = {},
  Wrapper: React.ElementType = React.Fragment,
) {
  const dom = new JSDOM("<!doctype html><div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const calls: Call[] = [];
  const none = () => null;
  const button = (name: string, onClick: () => void) =>
    React.createElement("button", { "data-name": name, onClick });
  const dependencies: Record<string, unknown> = {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "lucide-react": { Check: none, Loader2: none, Plus: none, Search: none },
    "@/lib/subtitles/search-query": searchQuery,
    "@/components/player/subtitle-menu/utils": { isVeryNewRelease: () => false },
    "@/components/player/subtitle-menu/subtitle-context-store": contextStore,
    "@/lib/auth": { useAuth: () => ({ authKey: null }) },
    "@/lib/settings": { useSettings: () => ({ settings }) },
    "@/lib/subtitles/added-subs": { markAddedSub() {}, useAddedSubs: () => new Set() },
    "@/lib/subtitles/addon-source": { gatherSubtitleAddons: () => addonList },
    "@/lib/subtitles/translation-jobs": { useTranslationJobs: () => [] },
    "@/lib/subtitles/language": language,
    "@/lib/subtitles/result-rows": resultRows,
    "@/lib/subtitles/provider-label": providerLabel,
    "@/lib/subtitles/search": {
      MANUAL_SUBTITLE_TIMEOUTS: { timeoutMs: 8_000, addonTimeoutMs: 16_000 },
      deduplicateAndRankSubtitleResults,
      searchSubtitles: (query: SubSearchQuery, opts: SearchOptions) =>
        new Promise<SubResult[]>((resolve) => calls.push({ query, opts, resolve })),
    },
    "@/lib/subtitles/title-search": {
      parseTitleQuery: () => ({ title: "Other" }),
      searchTitleCandidates: () => titleLookup,
      bestCandidate: ([first]: unknown[]) =>
        first ?? { imdbId: "tt200", type: "movie", name: "Other" },
    },
    "../bp-i18n": { useBpT: () => (message: string) => message },
    "../bp-keyboard": {
      BpKeyboard: (p: { onChar: (c: string) => void }) => button("key", () => p.onChar("x")),
    },
    "./bp-subtitle-parts": {
      LABEL: "",
      NOTE: "",
      SPIN: "",
      Row: (p: { children: unknown }) => p.children,
      Chip: (p: { label: string; onPress: () => void }) => button(p.label, p.onPress),
      Stepper: (p: { label: string; value: string; onStep: (by: number) => void }) => [
        button(`${p.label} -`, () => p.onStep(-1)),
        button(`${p.label} +`, () => p.onStep(1)),
        React.createElement("i", { "data-stepper": p.label }, p.value),
      ],
      SubLine: (p: { title: string; onPress: () => void }) =>
        React.createElement("button", { "data-row": p.title, onClick: p.onPress }),
      resultDetail: () => "",
      tagsOf: () => [],
    },
  };
  const source = readFileSync(
    new URL("../src/views/big-picture/player/bp-subtitle-find.tsx", import.meta.url),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const exports: any = {};
  new Function("require", "exports", code)((id: string) => {
    assert.ok(id in dependencies, `Unexpected module ${id}`);
    return dependencies[id];
  }, exports);
  const root = createRoot(document.getElementById("root")!);
  const flush = async () => {
    await React.act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
  };
  const render = async (ctx: contextStore.SubtitleContentContext) => {
    await React.act(async () => {
      root.render(
        React.createElement(
          Wrapper,
          null,
          React.createElement(exports.BpSubtitleFind, {
            home: target,
            metaTitle: "Movie",
            playing: ctx,
            hideHI: false,
            forcedOnly: false,
            ...filters,
            onAddSubtitle: async () => true,
          }),
        ),
      );
    });
    await flush();
  };
  await render(context);
  return {
    calls,
    flush,
    render,
    press: async (name: string) => {
      const target = document.querySelector<HTMLButtonElement>(`[data-name="${name}"]`);
      assert.ok(target, name);
      await React.act(async () => target.click());
      await flush();
    },
    text: () => document.body.textContent ?? "",
    stepper: (label: string) =>
      document.querySelector(`[data-stepper="${label}"]`)?.textContent ?? null,
    row: (id: string) => document.querySelector<HTMLButtonElement>(`[data-row="${id}"]`),
    shown: () =>
      [...document.querySelectorAll("[data-row]")].map((el) => el.getAttribute("data-row")),
    dispose: async () => {
      await React.act(async () => root.unmount());
      dom.window.close();
    },
  };
}

test("the TV search asks again with the file's hash and keeps its rows meanwhile", async () => {
  const p = await panel();
  try {
    assert.equal(p.calls.length, 1);
    await React.act(async () => p.calls[0].opts.onPartial?.([row("a")], 1));
    await p.render(hashed);
    assert.equal(p.calls.length, 1, "the running search finishes first");
    p.calls[0].resolve([row("a"), row("b")]);
    await p.flush();
    assert.equal(p.calls.length, 2);
    assert.equal(p.calls[1].query.videoHash, hashed.videoHash);
    await React.act(async () => p.calls[1].opts.onPartial?.([row("c")], 1));
    assert.deepEqual(p.shown(), ["a", "b"]);
    p.calls[1].resolve([row("c"), row("b")]);
    await p.flush();
    assert.deepEqual(p.shown(), ["a", "b", "c"]);
    await p.render({ ...hashed });
    assert.equal(p.calls.length, 2, "one hash is asked for once");
  } finally {
    await p.dispose();
  }
});

test("the focused row stays on the TV list when new rows come in above it", async () => {
  const p = await panel();
  try {
    const first = Array.from({ length: 60 }, (_, i) => row(`r${i}`));
    p.calls[0].resolve(first);
    await p.flush();
    assert.equal(p.shown().length, 40, "one page");
    p.row("r39")!.focus();
    await p.render(hashed);
    p.calls[1].resolve([row("n0"), row("n1"), ...first]);
    await p.flush();
    assert.equal(p.shown()[0], "n0");
    assert.equal(document.activeElement?.getAttribute("data-row"), "r39");
  } finally {
    await p.dispose();
  }
});

test("a hash does not disturb a TV search for another title", async () => {
  const p = await panel();
  try {
    p.calls[0].resolve([row("a")]);
    await p.flush();
    await p.press("key");
    await p.press("Search");
    assert.equal(p.calls.length, 2);
    assert.equal(p.calls[1].query.imdbId, "tt200");
    p.calls[1].resolve([row("other")]);
    await p.render(hashed);
    assert.equal(p.calls.length, 2);
    assert.deepEqual(p.shown(), ["other"]);

    await p.press("Back to what's playing");
    assert.equal(p.calls[2].query.videoHash, hashed.videoHash);
    p.calls[2].resolve([row("a")]);
    await p.flush();
    assert.equal(p.calls.length, 3, "going back searches once, with the hash");
  } finally {
    await p.dispose();
  }
});

test("a TV search never asks with the hash of a file that stopped playing", async () => {
  const p = await panel();
  try {
    await p.render(hashed);
    await p.render(playing);
    p.calls[0].resolve([row("a")]);
    await p.flush();
    assert.equal(p.calls.length, 1);
    await p.render({ ...hashed, videoHash: "fedcba9876543210" });
    assert.equal(p.calls.length, 2);
    assert.equal(p.calls[1].query.videoHash, "fedcba9876543210");
  } finally {
    await p.dispose();
  }
});

test("rows that came in one go stay on the TV list while it asks again", async () => {
  const p = await panel();
  try {
    await p.render(hashed);
    p.calls[0].resolve([row("a")]);
    await p.flush();
    assert.equal(p.calls.length, 2);
    assert.deepEqual(p.shown(), ["a"]);
  } finally {
    await p.dispose();
  }
});

for (const hashFirst of [true, false]) {
  test(`looking up another title drops the waiting TV search (hash first: ${hashFirst})`, async () => {
    let found: (rows: unknown[]) => void = () => {};
    titleLookup = new Promise((resolve) => (found = resolve));
    const p = await panel();
    try {
      await React.act(async () => p.calls[0].opts.onPartial?.([row("a")], 1));
      if (hashFirst) await p.render(hashed);
      await p.press("key");
      await p.press("Search");
      if (!hashFirst) await p.render(hashed);
      p.calls[0].resolve([row("a")]);
      await p.flush();
      assert.equal(p.calls.length, 1, "nothing is asked for the old title");
      assert.deepEqual(p.shown(), []);
      found([]);
      await p.flush();
      assert.equal(p.calls.length, 2);
      assert.equal(p.calls[1].query.imdbId, "tt200");
    } finally {
      titleLookup = Promise.resolve([]);
      await p.dispose();
    }
  });
}

test("only the last of two TV title lookups is searched", async () => {
  const p = await panel();
  try {
    p.calls[0].resolve([row("a")]);
    await p.flush();
    const lookups: Array<() => void> = [];
    for (const imdbId of ["tt201", "tt202"]) {
      titleLookup = new Promise((resolve) =>
        lookups.push(() => resolve([{ imdbId, type: "movie", name: imdbId }])),
      );
      await p.press("key");
      await p.press(lookups.length === 1 ? "Search" : "Searching…");
    }
    for (const finish of lookups.reverse()) {
      finish();
      await p.flush();
    }
    assert.deepEqual(
      p.calls.slice(1).map((c) => c.query.imdbId),
      ["tt202"],
    );
  } finally {
    titleLookup = Promise.resolve([]);
    await p.dispose();
  }
});

test("a TV title lookup that ends after the panel closed searches nothing", async () => {
  let found: (rows: unknown[]) => void = () => {};
  titleLookup = new Promise((resolve) => (found = resolve));
  const p = await panel();
  p.calls[0].resolve([row("a")]);
  await p.flush();
  await p.press("key");
  await p.press("Search");
  await p.dispose();
  titleLookup = Promise.resolve([]);
  found([]);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(p.calls.length, 1);
});

test("the TV list keeps the user's language first when the hash brings in another one", async () => {
  const p = await panel();
  try {
    p.calls[0].resolve([row("english")]);
    await p.flush();
    await p.render(hashed);
    p.calls[1].resolve([row("spanish", "es")]);
    await p.flush();
    assert.deepEqual(p.shown(), ["english", "spanish"]);
  } finally {
    await p.dispose();
  }
});

test("rows that the hash brings to the TV list take their place by rank", async () => {
  const p = await panel();
  try {
    p.calls[0].resolve([{ ...row("popular"), downloads: 100 }]);
    await p.flush();
    await p.render(hashed);
    p.calls[1].resolve([
      { ...row("matched"), hash: "moviehash" },
      { ...row("rare"), downloads: 1 },
    ]);
    await p.flush();
    assert.deepEqual(p.shown(), ["matched", "popular", "rare"]);
  } finally {
    await p.dispose();
  }
});

test("the TV list puts a translating addon's offers after the user's language", async () => {
  const p = await panel();
  try {
    p.calls[0].resolve([
      row("unknown", "und"),
      row("spanish", "es"),
      row("offer", "Make Hindi"),
      row("english"),
    ]);
    await p.flush();
    assert.deepEqual(p.shown(), ["english", "offer", "spanish", "unknown"]);
  } finally {
    await p.dispose();
  }
});

test("a TV row keeps what the first search knew about it", async () => {
  const p = await panel();
  try {
    p.calls[0].resolve([{ ...row("known"), downloads: 500 }]);
    await p.flush();
    await p.render(hashed);
    p.calls[1].resolve([{ ...row("another"), downloads: 100 }, row("known")]);
    await p.flush();
    assert.deepEqual(p.shown(), ["known", "another"]);
  } finally {
    await p.dispose();
  }
});

test("a waiting TV search is dropped when the panel closes", async () => {
  const p = await panel();
  await React.act(async () => p.calls[0].opts.onPartial?.([row("a")], 1));
  await p.render(hashed);
  await p.dispose();
  p.calls[0].resolve([row("a")]);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(p.calls.length, 1);
});

test("the TV list puts the playing file's release before a popular one for another release", async () => {
  const p = await panel();
  try {
    const release = "Movie.2024.1080p.WEB-DL-GROUP.mkv";
    assert.deepEqual(p.calls[0].opts.streamHints, {
      title: "Movie",
      release,
      releaseGroup: null,
      labels: null,
      source: null,
      resolution: null,
      season: null,
      episode: null,
      absoluteEpisode: null,
    });
    p.calls[0].resolve([
      { ...row("popular"), downloads: 100, release: "Movie.2024.1080p.BluRay-OTHER" },
    ]);
    await p.flush();
    await p.render(hashed);
    p.calls[1].resolve([
      { ...row("rare"), downloads: 1, release: "Movie.2024.1080p.WEB-DL-GROUP" },
    ]);
    await p.flush();
    assert.deepEqual(p.shown(), ["Movie.2024.1080p.WEB-DL-GROUP", "Movie.2024.1080p.BluRay-OTHER"]);
  } finally {
    await p.dispose();
  }
});

test("a TV search for another title does not rank by the playing file", async () => {
  const p = await panel();
  try {
    p.calls[0].resolve([row("a")]);
    await p.flush();
    await p.press("key");
    await p.press("Search");
    const { title, release } = p.calls[1].opts.streamHints!;
    assert.deepEqual([title, release], ["Other", null]);
  } finally {
    await p.dispose();
  }
});

for (const lookupFirst of [true, false]) {
  test(`a title typed on the TV while the addons load is searched with them (lookup first: ${lookupFirst})`, async () => {
    let found: (rows: unknown[]) => void = () => {};
    let loaded: (addons: unknown[]) => void = () => {};
    titleLookup = new Promise((resolve) => (found = resolve));
    addonList = new Promise((resolve) => (loaded = resolve));
    const p = await panel();
    try {
      await p.press("key");
      await p.press("Search");
      const steps = [() => found([]), () => loaded([{ transportUrl: "https://addon.test" }])];
      for (const step of lookupFirst ? steps : steps.reverse()) {
        step();
        await p.flush();
      }
      assert.deepEqual(
        p.calls.map((c) => [c.query.imdbId, c.opts.addons?.length]),
        [["tt200", 1]],
      );
    } finally {
      titleLookup = Promise.resolve([]);
      addonList = Promise.resolve([]);
      await p.dispose();
    }
  });
}

test("the TV search asks for an anime episode by the number the providers use", async () => {
  const entry = { imdbId: "tt100", type: "series", title: "Show", season: 1, episode: 5 };
  const p = await panel(entry, {
    ...playing,
    candidateIds: ["kitsu:43078:5"],
    stremioId: "kitsu:43078",
    searchSeason: 17,
    searchEpisode: 18,
    absoluteEpisode: 400,
  });
  try {
    const { query, opts } = p.calls[0];
    assert.deepEqual([query.season, query.episode], [17, 18]);
    assert.deepEqual([opts.streamHints?.season, opts.streamHints?.episode], [17, 18]);
    assert.equal(opts.streamHints?.absoluteEpisode, 400);
  } finally {
    await p.dispose();
  }
});

for (const [kind, target, advice] of [
  ["a film", home, /Try another title above\.$/],
  [
    "an episode",
    { ...home, type: "series", season: 1, episode: 2 },
    /adjust the season and episode/,
  ],
] as const) {
  test(`the TV advice after an empty search fits ${kind}`, async () => {
    const p = await panel(target);
    try {
      p.calls[0].resolve([]);
      await p.flush();
      const note = [...document.querySelectorAll("p")].at(-1)?.textContent ?? "";
      assert.match(note, advice);
    } finally {
      await p.dispose();
    }
  });
}

const animeEntry = { imdbId: "tt100", type: "series", title: "Show", season: 1, episode: 5 };
const animeIds = { ...playing, candidateIds: ["kitsu:43078:5"], stremioId: "kitsu:43078" };
const episodeOf = ({ query }: Call) => [query.season, query.episode];

test("the TV steppers count on from the number the providers use", async () => {
  const p = await panel(animeEntry, { ...animeIds, searchSeason: 2, searchEpisode: 5 });
  try {
    assert.deepEqual([p.stepper("Season"), p.stepper("Episode")], ["2", "5"]);
    await p.press("Episode +");
    assert.deepEqual(episodeOf(p.calls[1]), [2, 6]);
    await p.press("Back to what's playing");
    assert.deepEqual(episodeOf(p.calls[2]), [2, 5]);
  } finally {
    await p.dispose();
  }
});

test("the TV search follows a providers' number that arrives after it started", async () => {
  const p = await panel(animeEntry, animeIds);
  try {
    assert.deepEqual(episodeOf(p.calls[0]), [1, 5]);
    await p.render({ ...animeIds, searchSeason: 2, searchEpisode: 5 });
    assert.equal(p.calls.length, 2);
    assert.deepEqual(episodeOf(p.calls[1]), [2, 5]);
    assert.equal(p.stepper("Season"), "2");
    await p.render({ ...animeIds, searchSeason: 2, searchEpisode: 6 });
    assert.deepEqual(episodeOf(p.calls[2]), [2, 6]);
  } finally {
    await p.dispose();
  }
});

test("a providers' number that arrives late leaves the person's own episode alone", async () => {
  const p = await panel(animeEntry, animeIds);
  try {
    await p.press("Episode +");
    await p.render({ ...animeIds, searchSeason: 2, searchEpisode: 5 });
    assert.equal(p.calls.length, 2);
    assert.equal(p.stepper("Episode"), "6");
  } finally {
    await p.dispose();
  }
});

test("a title lookup on the TV is not dropped for a providers' number that arrives late", async () => {
  let found: (rows: unknown[]) => void = () => {};
  titleLookup = new Promise((resolve) => (found = resolve));
  const p = await panel(animeEntry, animeIds);
  try {
    p.calls[0].resolve([]);
    await p.flush();
    await p.press("key");
    await p.press("Search");
    await p.render({ ...animeIds, searchSeason: 2, searchEpisode: 5 });
    found([]);
    await p.flush();
    assert.deepEqual(
      p.calls.map((c) => c.query.imdbId),
      ["tt100", "tt200"],
    );
  } finally {
    titleLookup = Promise.resolve([]);
    await p.dispose();
  }
});

test("a TV stepper at 1 asks for nothing when it is pressed down", async () => {
  for (const known of [animeIds, { ...animeIds, searchEpisode: 1 }]) {
    const p = await panel({ ...animeEntry, episode: 1 }, known);
    try {
      await p.press("Season -");
      await p.press("Episode -");
      assert.equal(p.calls.length, 1);
      await p.press("Season +");
      assert.deepEqual(episodeOf(p.calls[1]), [2, 1]);
    } finally {
      await p.dispose();
    }
  }
});

test("rows that only a filter hides are counted on the TV and not called missing", async () => {
  const p = await panel(home, playing, { forcedOnly: true });
  try {
    p.calls[0].resolve([row("a"), row("b")]);
    await p.flush();
    const note = [...document.querySelectorAll("p")].at(-1)?.textContent;
    assert.equal(note, "{shown} of {total}");
  } finally {
    await p.dispose();
  }
});

test("the TV search does not start over when the playing details are gone for a moment", async () => {
  const known = { ...animeIds, searchSeason: 2, searchEpisode: 5 };
  const p = await panel(animeEntry, known);
  try {
    for (const context of [animeIds, known]) await p.render(context);
    assert.equal(p.calls.length, 1);
    await p.render({ ...known, searchEpisode: 6 });
    assert.deepEqual(episodeOf(p.calls[1]), [2, 6]);
  } finally {
    await p.dispose();
  }
});

test("the TV search field follows the providers' number but keeps what is being typed", async () => {
  for (const typed of [false, true]) {
    const p = await panel(animeEntry, animeIds);
    try {
      if (typed) await p.press("key");
      await p.render({ ...animeIds, searchSeason: 2, searchEpisode: 5 });
      assert.equal(p.text().includes(typed ? "Show S01E05x" : "Show S02E05"), true);
    } finally {
      await p.dispose();
    }
  }
});

test("a providers' number that arrives before the addons is part of the first TV search", async () => {
  let loaded: (addons: unknown[]) => void = () => {};
  addonList = new Promise((resolve) => (loaded = resolve));
  const p = await panel(animeEntry, animeIds);
  try {
    await p.render({ ...animeIds, searchSeason: 2, searchEpisode: 5 });
    assert.equal(p.calls.length, 0);
    loaded([{ transportUrl: "https://addon.test" }]);
    await p.flush();
    assert.deepEqual(
      p.calls.map((call) => [...episodeOf(call), call.opts.addons?.length]),
      [[2, 5, 1]],
    );
  } finally {
    addonList = Promise.resolve([]);
    await p.dispose();
  }
});

test("a title lookup on the TV is searched when React mounts the page twice", async () => {
  const p = await panel(home, playing, {}, React.StrictMode);
  try {
    p.calls.at(-1)!.resolve([]);
    await p.flush();
    const before = p.calls.length;
    await p.press("key");
    await p.press("Search");
    assert.deepEqual(
      p.calls.slice(before).map((call) => call.query.imdbId),
      ["tt200"],
    );
  } finally {
    await p.dispose();
  }
});

test("the TV list follows a change of the preferred languages", async (t) => {
  t.after(() => (settings.preferredSubLangs = ["English"]));
  const p = await panel();
  try {
    p.calls[0].resolve([row("en"), row("el", "el")]);
    await p.flush();
    assert.deepEqual(p.shown(), ["en", "el"]);
    settings.preferredSubLangs = ["Greek"];
    await p.render(playing);
    assert.deepEqual(p.shown(), ["el", "en"]);
  } finally {
    await p.dispose();
  }
});

const sameShow = { imdbId: "tt100", type: "series", name: "Show" };
const goesBack = () => !!document.querySelector(`[data-name="Back to what's playing"]`);

test("the TV buttons and a title lookup find back to an anime counted without seasons", async () => {
  const p = await panel(animeEntry, { ...animeIds, searchEpisode: 1000 });
  try {
    await p.press("Season +");
    assert.equal(goesBack(), true);
    await p.press("Season -");
    titleLookup = Promise.resolve([sameShow]);
    await p.press("key");
    await p.press("Searching…");
    assert.deepEqual(p.calls.map(episodeOf), [
      [undefined, 1000],
      [2, 1000],
      [undefined, 1000],
      [undefined, 1000],
    ]);
    assert.equal(p.calls[2].query.filename, animeIds.filename);
    assert.equal(p.calls[3].query.filename, animeIds.filename);
    assert.equal(goesBack(), false);
    titleLookup = Promise.resolve([{ ...sameShow, imdbId: "tt300", name: "Another" }]);
    await p.press("key");
    await p.press("Searching…");
    assert.deepEqual(episodeOf(p.calls[4]), [1, 1000], "another show has its seasons");
  } finally {
    titleLookup = Promise.resolve([]);
    await p.dispose();
  }
});

test("a show with seasons keeps its season 1 when a TV button changes the episode", async () => {
  const p = await panel(animeEntry, animeIds);
  try {
    await p.press("Episode +");
    assert.deepEqual(episodeOf(p.calls[1]), [1, 6]);
  } finally {
    await p.dispose();
  }
});

test("a TV title lookup of the same show uses a providers' number that arrived meanwhile", async () => {
  let answer: (rows: unknown[]) => void = () => {};
  titleLookup = new Promise((resolve) => (answer = resolve));
  const p = await panel(animeEntry, animeIds);
  try {
    p.calls[0].resolve([]);
    await p.flush();
    await p.press("key");
    await p.press("Search");
    await p.render({ ...animeIds, searchSeason: 2, searchEpisode: 5 });
    answer([sameShow]);
    await p.flush();
    assert.deepEqual(p.calls.map(episodeOf), [
      [1, 5],
      [2, 5],
    ]);
    assert.equal(p.calls[1].query.filename, animeIds.filename);
    assert.equal(goesBack(), false);
  } finally {
    titleLookup = Promise.resolve([]);
    await p.dispose();
  }
});

test("a TV search by title asks Wyzie only while it is switched on", async (t) => {
  t.after(() => (settings.subProvidersEnabled = {}));
  for (const wyzie of [undefined, false, true]) {
    settings.subProvidersEnabled = { wyzie };
    const p = await panel({ ...home, imdbId: "" });
    try {
      assert.equal(p.calls[0].opts.providers?.wyzie, wyzie === true);
    } finally {
      await p.dispose();
    }
  }
});

test("the TV search joins a providers' number that arrives where the buttons already are", async () => {
  const p = await panel(animeEntry, animeIds);
  try {
    await p.press("Season +");
    assert.equal(goesBack(), true);
    await p.render({ ...animeIds, searchSeason: 2, searchEpisode: 5 });
    assert.equal(goesBack(), false);
    assert.deepEqual(p.calls.map(episodeOf), [
      [1, 5],
      [2, 5],
      [2, 5],
    ]);
    assert.equal(p.calls[2].query.filename, animeIds.filename);
  } finally {
    await p.dispose();
  }
});
