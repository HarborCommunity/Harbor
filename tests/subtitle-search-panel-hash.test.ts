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
import * as searchCache from "../src/lib/subtitles/search-cache";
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

let titleLookup: Promise<unknown[]> = Promise.resolve([]);
let typedEpisode: object = {};
let addonList: Promise<unknown[]> = Promise.resolve([]);
let listHints: unknown;
let listKeyShown: unknown;
let targetBar: { onSeason: (n: number) => void; onEpisode: (n: number) => void };
let suggestions: { onPick: (title: object) => void };

function row(id: string): SubResult {
  return { id, url: `https://subs.test/${id}.srt`, lang: "en", source: "addon", title: "Addon" };
}

async function panel(video: object = { metaImdbId: "tt100", metaTitle: "Movie" }) {
  const dom = new JSDOM("<!doctype html><div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const calls: Call[] = [];
  const none = () => null;
  const dependencies: Record<string, unknown> = {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "lucide-react": { Loader2: none, Search: none, SlidersHorizontal: none, X: none },
    "@/lib/subtitles/search-query": searchQuery,
    "@/lib/auth": { useAuth: () => ({ authKey: null }) },
    "@/lib/subtitles/addon-source": { gatherSubtitleAddons: () => addonList },
    "@/lib/subtitles/language": language,
    "@/components/hover-tooltip": { HoverTooltip: (p: { children: unknown }) => p.children },
    "@/lib/subtitles/search": {
      MANUAL_SUBTITLE_TIMEOUTS: { timeoutMs: 8_000, addonTimeoutMs: 16_000 },
      deduplicateAndRankSubtitleResults,
      searchSubtitles: (query: SubSearchQuery, opts: SearchOptions) =>
        new Promise<SubResult[]>((resolve) => calls.push({ query, opts, resolve })),
    },
    "@/lib/subtitles/provider-label": providerLabel,
    "@/lib/subtitles/title-search": {
      bestCandidate: () => null,
      parseTitleQuery: (title: string) => ({ title, ...typedEpisode }),
      searchTitleCandidates: () => titleLookup,
    },
    "@/lib/settings": { useSettings: () => ({ settings }) },
    "@/lib/i18n": { useT: () => (message: string) => message },
    "./subtitle-context-store": contextStore,
    "../menu-keys": { PlayerMenuKeys: none },
    "./utils": { isVeryNewRelease: () => false },
    "./search-results": {
      FilterChip: (p: { children: string; onClick: () => void }) =>
        React.createElement("button", { "data-chip": p.children, onClick: p.onClick }),
      LangGroup: (props: { items: SubResult[]; streamHints: unknown; listKey: unknown }) => {
        const { items } = props;
        listHints = props.streamHints;
        listKeyShown = props.listKey;
        return React.createElement(
          "ul",
          null,
          items.map((r) => React.createElement("li", { key: r.url, "data-id": r.id })),
        );
      },
    },
    "@/lib/subtitles/search-cache": searchCache,
    "@/lib/subtitles/result-rows": resultRows,
    "./title-suggest": {
      TargetBar: (props: typeof targetBar) => {
        targetBar = props;
        return null;
      },
      TitleSuggestDropdown: (props: typeof suggestions) => {
        suggestions = props;
        return null;
      },
    },
  };
  const source = readFileSync(
    new URL("../src/components/player/subtitle-menu/search-section.tsx", import.meta.url),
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
  await React.act(async () => {
    root.render(
      React.createElement(exports.SearchSection, {
        ...video,
        onAddSubtitle: async () => true,
      }),
    );
  });
  await flush();
  return {
    calls,
    flush,
    shown: () => [...document.querySelectorAll("li")].map((li) => li.getAttribute("data-id")),
    searchFor: async (title: string) => {
      const props = (): any => {
        const input: any = document.querySelector("input");
        return input[Object.keys(input).find((key) => key.startsWith("__reactProps$"))!];
      };
      await React.act(async () => props().onChange({ target: { value: title } }));
      await React.act(async () => props().onKeyDown({ key: "Enter" }));
      await flush();
    },
    pressSearch: async () => {
      const button = [...document.querySelectorAll("button")].find(
        (b) => b.textContent === "Search",
      );
      await React.act(async () => button!.click());
      await flush();
    },
    dispose: async () => {
      await React.act(async () => root.unmount());
      contextStore.publishSubtitleContext(null);
      dom.window.close();
    },
  };
}

const playing = {
  candidateIds: ["tt100"],
  stremioId: "tt100",
  filename: "Movie.2024.1080p.WEB-DL-GROUP.mkv",
  videoHash: null,
  videoSize: null,
};

test("the open search panel keeps its rows while it searches again with the file's hash", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    assert.equal(p.calls.length, 1);
    p.calls[0].resolve([row("a"), row("b")]);
    await p.flush();
    assert.deepEqual(p.shown(), ["a", "b"]);

    await React.act(async () => {
      contextStore.publishSubtitleContext({
        ...playing,
        videoHash: "0123456789abcdef",
        videoSize: 700_000_000,
      });
    });
    await p.flush();
    assert.equal(p.calls.length, 2, "the hash starts another search");
    assert.equal(p.calls[1].query.videoHash, "0123456789abcdef");
    assert.deepEqual(p.shown(), ["a", "b"], "the rows stay while it runs");
    await React.act(async () => p.calls[1].opts.onPartial?.([row("c")], 1));
    await p.flush();
    assert.deepEqual(p.shown(), ["a", "b"], "a partial answer doesn't reshuffle them");
    assert.match(
      document.body.textContent ?? "",
      /Still searching/,
      "it still says it is searching",
    );

    p.calls[1].resolve([row("c"), row("a"), row("b")]);
    await p.flush();
    assert.deepEqual(p.shown(), ["c", "a", "b"]);
  } finally {
    await p.dispose();
  }
});

const hashed = { ...playing, videoHash: "0123456789abcdef", videoSize: 700_000_000 };

test("a hash that arrives during the first search lets it finish into the list", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    await React.act(async () => p.calls[0].opts.onPartial?.([row("a")], 2));
    assert.deepEqual(p.shown(), ["a"]);
    await React.act(async () => contextStore.publishSubtitleContext(hashed));
    await p.flush();
    assert.equal(p.calls.length, 1, "the running search is not replaced");
    await React.act(async () => p.calls[0].opts.onPartial?.([row("a"), row("b")], 1));
    assert.deepEqual(p.shown(), ["a", "b"]);

    p.calls[0].resolve([row("a"), row("b"), row("c"), row("d")]);
    await p.flush();
    assert.deepEqual(p.shown(), ["a", "b", "c", "d"]);
    assert.equal(p.calls.length, 2, "the search with the hash follows it");
    assert.equal(p.calls[1].query.videoHash, hashed.videoHash);
  } finally {
    await p.dispose();
  }
});

test("a hash that arrives before the first rows does not restart the search", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    await React.act(async () => contextStore.publishSubtitleContext(hashed));
    await p.flush();
    assert.equal(p.calls.length, 1);
    p.calls[0].resolve([row("a")]);
    await p.flush();
    assert.equal(p.calls.length, 2);
    assert.deepEqual(p.shown(), ["a"], "its rows stay while the search with the hash runs");
  } finally {
    await p.dispose();
  }
});

test("a search with the hash shows rows as they come when the first one found none", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    await React.act(async () => contextStore.publishSubtitleContext(hashed));
    p.calls[0].resolve([]);
    await p.flush();
    await React.act(async () => p.calls[1].opts.onPartial?.([row("a")], 1));
    assert.deepEqual(p.shown(), ["a"]);
  } finally {
    await p.dispose();
  }
});

for (const hashFirst of [true, false]) {
  test(`looking up another title drops the search with the hash (hash first: ${hashFirst})`, async () => {
    let found: (rows: unknown[]) => void = () => {};
    titleLookup = new Promise((resolve) => (found = resolve));
    contextStore.publishSubtitleContext(playing);
    const p = await panel();
    const publishHash = () => React.act(async () => contextStore.publishSubtitleContext(hashed));
    try {
      await React.act(async () => p.calls[0].opts.onPartial?.([row("a")], 1));
      if (hashFirst) await publishHash();
      await p.searchFor("Other");
      if (!hashFirst) await publishHash();
      p.calls[0].resolve([row("a")]);
      await p.flush();
      assert.equal(p.calls.length, 1, "nothing is asked for the old title");
      assert.deepEqual(p.shown(), []);
      found([]);
      await p.flush();
      const later = p.calls.slice(1).map((c) => c.query);
      assert.ok(later.length > 0);
      assert.ok(later.every((q) => q.title === "Other" && q.videoHash === undefined));
    } finally {
      titleLookup = Promise.resolve([]);
      await p.dispose();
    }
  });
}

test("only the last of two title lookups is searched", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    const lookups: Array<() => void> = [];
    for (const title of ["Alpha", "Beta"]) {
      titleLookup = new Promise((resolve) => lookups.push(() => resolve([])));
      await p.searchFor(title);
    }
    for (const finish of lookups.reverse()) {
      finish();
      await p.flush();
    }
    assert.deepEqual(
      p.calls.slice(1).map((c) => c.query.title),
      ["Beta"],
    );
  } finally {
    titleLookup = Promise.resolve([]);
    await p.dispose();
  }
});

test("a title looked up again comes back from the cache", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    for (const title of ["First", "Second"]) {
      const before = p.calls.length;
      await p.searchFor(title);
      assert.equal(p.calls.length, before + 1, "one search for each title");
      p.calls[before].resolve([row(title)]);
      await p.flush();
    }
    await p.searchFor("First");
    assert.equal(p.calls.length, 3);
    assert.deepEqual(p.shown(), ["First"]);
  } finally {
    await p.dispose();
  }
});

test("the search cache keeps only the last searches", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    const look = async (title: string) => {
      const before = p.calls.length;
      await p.searchFor(title);
      for (const call of p.calls.slice(before)) call.resolve([row(title)]);
      await p.flush();
      return p.calls.length - before;
    };
    for (let i = 0; i <= 50; i++) await look(`Title ${i}`);
    assert.equal(await look("Title 49"), 0);
    assert.equal(await look("Title 0"), 1);
  } finally {
    await p.dispose();
  }
});

test("a title that had no subtitles is asked for again", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    for (const [title, found] of [
      ["First", []],
      ["Second", [row("second")]],
      ["First", [row("late")]],
    ] as const) {
      const before = p.calls.length;
      await p.searchFor(title);
      assert.equal(p.calls.length, before + 1);
      p.calls[before].resolve([...found]);
      await p.flush();
    }
    assert.deepEqual(p.shown(), ["late"]);
  } finally {
    await p.dispose();
  }
});

test("a search with the hash that found nothing is repeated when its video plays again", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  const play = async (context: typeof playing | typeof hashed) => {
    await React.act(async () => contextStore.publishSubtitleContext(context));
    await p.flush();
  };
  try {
    p.calls[0].resolve([row("a")]);
    await p.flush();
    await play(hashed);
    p.calls[1].resolve([]);
    await p.flush();
    assert.deepEqual(p.shown(), ["a"]);
    await play({ ...playing, candidateIds: ["tt200"], stremioId: "tt200" });
    assert.equal(p.calls.length, 3);
    p.calls[2].resolve([row("other")]);
    await p.flush();
    await play(hashed);
    assert.equal(p.calls.length, 4);
    assert.equal(p.calls[3].query.videoHash, hashed.videoHash);
  } finally {
    await p.dispose();
  }
});

test("a title lookup that ends after the panel closed searches nothing", async () => {
  let found: (rows: unknown[]) => void = () => {};
  titleLookup = new Promise((resolve) => (found = resolve));
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  await p.searchFor("Other");
  await p.dispose();
  titleLookup = Promise.resolve([]);
  found([]);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(p.calls.length, 1);
});

test("a background search never takes rows off the list", async () => {
  for (const [found, expected] of [
    [[], ["a", "b"]],
    [
      ["b", "c"],
      ["b", "c", "a"],
    ],
  ]) {
    contextStore.publishSubtitleContext(playing);
    const p = await panel();
    try {
      p.calls[0].resolve([row("a"), row("b")]);
      await p.flush();
      await React.act(async () => contextStore.publishSubtitleContext(hashed));
      await p.flush();
      await React.act(async () => p.calls[1].opts.onPartial?.([], 1));
      p.calls[1].resolve(found.map(row));
      await p.flush();
      assert.deepEqual(p.shown(), expected);
      assert.doesNotMatch(document.body.textContent ?? "", /Still searching/);
    } finally {
      await p.dispose();
    }
  }
});

test("rows that the search with the hash adds take their place by rank", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    p.calls[0].resolve([{ ...row("popular"), downloads: 100 }]);
    await p.flush();
    await React.act(async () => contextStore.publishSubtitleContext(hashed));
    await p.flush();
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

test("a row keeps what the first search knew about it", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    p.calls[0].resolve([{ ...row("known"), downloads: 500 }]);
    await p.flush();
    await React.act(async () => contextStore.publishSubtitleContext(hashed));
    await p.flush();
    p.calls[1].resolve([{ ...row("another"), downloads: 100 }, row("known")]);
    await p.flush();
    assert.deepEqual(p.shown(), ["known", "another"]);
  } finally {
    await p.dispose();
  }
});

test("going back to a video without a title does not keep searching", async () => {
  const p = await panel({});
  try {
    await p.searchFor("Other");
    p.calls[0].resolve([row("a")]);
    await p.flush();
    const back = document.querySelector<HTMLButtonElement>(
      '[aria-label="Back to what\'s playing"]',
    );
    await React.act(async () => back!.click());
    await p.flush();
    assert.equal(p.calls.length, 1);
    assert.doesNotMatch(document.body.textContent ?? "", /Searching/);
  } finally {
    await p.dispose();
  }
});

test("a waiting background search is dropped when the panel closes", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  await React.act(async () => p.calls[0].opts.onPartial?.([row("a")], 1));
  await React.act(async () => contextStore.publishSubtitleContext(hashed));
  await p.dispose();
  p.calls[0].resolve([row("a")]);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(p.calls.length, 1);
});

test("a search for another title still starts from an empty list", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    p.calls[0].resolve([row("a")]);
    await p.flush();
    await React.act(async () => {
      contextStore.publishSubtitleContext({
        ...playing,
        candidateIds: ["tt200"],
        stremioId: "tt200",
      });
    });
    await p.flush();
    assert.equal(p.calls.length, 2);
    assert.deepEqual(p.shown(), [], "rows of what played before are gone");
  } finally {
    await p.dispose();
  }
});

test("the list puts the playing file's release before a popular one for another release", async () => {
  contextStore.publishSubtitleContext(playing);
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
    await React.act(async () => contextStore.publishSubtitleContext(hashed));
    await p.flush();
    p.calls[1].resolve([
      { ...row("rare"), downloads: 1, release: "Movie.2024.1080p.WEB-DL-GROUP" },
    ]);
    await p.flush();
    assert.deepEqual(p.shown(), ["rare", "popular"]);
  } finally {
    await p.dispose();
  }
});

test("another title's name is never taken for a release", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    await p.searchFor("Charlotte's Web");
    const hints = p.calls[1].opts.streamHints!;
    assert.deepEqual([hints.title, hints.release, hints.source], ["Charlotte's Web", null, null]);
    p.calls[1].resolve([row("a")]);
    await p.flush();
    assert.deepEqual(listHints, hints, "the match shown on a row follows the same details");
  } finally {
    await p.dispose();
  }
});

test("an anime episode is ranked by the number the subtitle providers use", async () => {
  contextStore.publishSubtitleContext({
    ...playing,
    candidateIds: ["kitsu:21:1100", "tt100:21:3"],
    searchEpisode: 1100,
  });
  const p = await panel();
  try {
    assert.equal(p.calls[0].query.episode, 1100);
    const { season, episode } = p.calls[0].opts.streamHints!;
    assert.deepEqual([season, episode], [21, 3]);
  } finally {
    await p.dispose();
  }
});

test("a list counts as another one for another title, not when the hash adds rows", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    p.calls[0].resolve([row("a")]);
    await p.flush();
    const first = listKeyShown;
    await React.act(async () => contextStore.publishSubtitleContext(hashed));
    await p.flush();
    p.calls[1].resolve([row("b")]);
    await p.flush();
    assert.equal(p.shown().length, 2);
    assert.equal(listKeyShown, first);
    await p.searchFor("Other");
    p.calls[2].resolve([row("c")]);
    await p.flush();
    assert.deepEqual(p.shown(), ["c"]);
    assert.notEqual(listKeyShown, first);
  } finally {
    await p.dispose();
  }
});

for (const lookupFirst of [true, false]) {
  test(`a title typed while the addons load is searched with them (lookup first: ${lookupFirst})`, async () => {
    let found: (rows: unknown[]) => void = () => {};
    let loaded: (addons: unknown[]) => void = () => {};
    titleLookup = new Promise((resolve) => (found = resolve));
    addonList = new Promise((resolve) => (loaded = resolve));
    contextStore.publishSubtitleContext(playing);
    const p = await panel();
    try {
      await p.searchFor("Other");
      const steps = [() => found([]), () => loaded([{ transportUrl: "https://addon.test" }])];
      for (const step of lookupFirst ? steps : steps.reverse()) {
        step();
        await p.flush();
      }
      assert.deepEqual(
        p.calls.map((c) => [c.query.title, c.opts.addons?.length]),
        [["Other", 1]],
      );
    } finally {
      titleLookup = Promise.resolve([]);
      addonList = Promise.resolve([]);
      await p.dispose();
    }
  });
}

test("a title lookup survives new details of the playing file", async () => {
  let found: (rows: unknown[]) => void = () => {};
  titleLookup = new Promise((resolve) => (found = resolve));
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    await p.searchFor("Other");
    await React.act(async () =>
      contextStore.publishSubtitleContext({ ...playing, filename: "Movie.2024.BluRay-NEW.mkv" }),
    );
    await p.flush();
    assert.equal(p.calls.length, 1, "the playing title is not asked for again");
    found([]);
    await p.flush();
    assert.deepEqual(
      p.calls.map((c) => c.query.title),
      ["Movie", "Other"],
    );
  } finally {
    titleLookup = Promise.resolve([]);
    await p.dispose();
  }
});

test("another episode picked during a title lookup is searched instead of the title", async () => {
  let found: (rows: unknown[]) => void = () => {};
  titleLookup = new Promise((resolve) => (found = resolve));
  const p = await panel({ metaImdbId: "tt100", metaTitle: "Show", season: 1, episode: 1 });
  try {
    await p.searchFor("Other");
    await React.act(async () => targetBar.onEpisode(2));
    await p.flush();
    found([]);
    await p.flush();
    assert.deepEqual(
      p.calls.map((c) => [c.query.title, c.query.episode]),
      [
        ["Show", 1],
        ["Show", 2],
      ],
    );
  } finally {
    titleLookup = Promise.resolve([]);
    await p.dispose();
  }
});

test("rows ranked for one release are not shown for another", async () => {
  const unnamed = { ...playing, candidateIds: ["tt300"], stremioId: "tt300", filename: null };
  const p = await panel();
  const play = async (release: string) => {
    await React.act(async () => contextStore.publishSubtitleContext({ ...unnamed, release }));
    await p.flush();
  };
  try {
    p.calls[0].resolve([row("a")]);
    await p.flush();
    await play("Movie 1080p BluRay");
    p.calls[1].resolve([row("bluray"), row("web")]);
    await p.flush();
    await play("Movie 1080p WEB-DL");
    assert.equal(p.calls.length, 3);
    assert.equal(p.calls[2].opts.streamHints?.release, "Movie 1080p WEB-DL");
    p.calls[2].resolve([row("web")]);
    await p.flush();
    const key = listKeyShown;
    await React.act(async () =>
      contextStore.publishSubtitleContext({
        ...unnamed,
        release: "Movie 1080p WEB-DL",
        source: "BluRay",
      }),
    );
    await p.flush();
    assert.equal(p.calls.length, 4, "the stream's own source counts too");
    p.calls[3].resolve([row("web")]);
    await p.flush();
    assert.notEqual(listKeyShown, key, "the list of another file starts on its first page");
  } finally {
    await p.dispose();
  }
});

test("the list orders languages: yours, an addon's offers, others, tags that name none", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    const langs = ["und", "es", "Make Hindi", "en"];
    p.calls[0].resolve(langs.map((lang) => ({ ...row(lang), lang })));
    await p.flush();
    assert.deepEqual(p.shown(), ["en", "Make Hindi", "es", "und"]);
  } finally {
    await p.dispose();
  }
});

test("rows that the hash adds keep the order of the preferred languages", async (t) => {
  settings.preferredSubLangs = ["English", "Greek"];
  t.after(() => (settings.preferredSubLangs = ["English"]));
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    p.calls[0].resolve([row("en")]);
    await p.flush();
    await React.act(async () => contextStore.publishSubtitleContext(hashed));
    await p.flush();
    p.calls[1].resolve([{ ...row("el"), lang: "el", downloads: 900 }]);
    await p.flush();
    assert.deepEqual(p.shown(), ["en", "el"]);
  } finally {
    await p.dispose();
  }
});

test("each filter makes another list, which starts on its first page", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    p.calls[0].resolve([{ ...row("a"), forced: true }]);
    await p.flush();
    const seen = new Set([listKeyShown]);
    for (const name of ["Hide HI/SDH", "Forced only", "Sort by source"]) {
      const chip = document.querySelector<HTMLButtonElement>(`[data-chip="${name}"]`);
      await React.act(async () => chip!.click());
      seen.add(listKeyShown);
    }
    assert.equal(seen.size, 4);
  } finally {
    await p.dispose();
  }
});

test("picking the title that is already shown brings its rows back", async () => {
  const p = await panel({ metaImdbId: "tt400", metaTitle: "Shown" });
  try {
    p.calls[0].resolve([row("a")]);
    await p.flush();
    const input: any = document.querySelector("input");
    const props = input[Object.keys(input).find((key) => key.startsWith("__reactProps$"))!];
    await React.act(async () => props.onFocus());
    await React.act(async () =>
      suggestions.onPick({ imdbId: "tt400", type: "movie", name: "Shown" }),
    );
    await p.flush();
    assert.deepEqual(p.shown(), ["a"]);
    assert.doesNotMatch(document.body.textContent ?? "", /Searching/);
  } finally {
    await p.dispose();
  }
});

for (const [kind, video, advice] of [
  ["a film", { metaImdbId: "tt500", metaTitle: "Film" }, /Try another title above\.$/],
  [
    "an episode",
    { metaImdbId: "tt501", metaTitle: "Show", season: 1, episode: 2 },
    /adjust the season and episode/,
  ],
] as const) {
  test(`the advice after an empty search fits ${kind}`, async () => {
    const p = await panel(video);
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

test("an episode list that arrives later ranks the rows again", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    p.calls[0].resolve([row("a")]);
    await p.flush();
    await React.act(async () =>
      contextStore.publishSubtitleContext({ ...playing, absoluteEpisode: 30 }),
    );
    await p.flush();
    const { title, absoluteEpisode } = p.calls.at(-1)!.opts.streamHints!;
    assert.deepEqual([title, absoluteEpisode], ["Movie", 30]);
  } finally {
    await p.dispose();
  }
});

test("a stepper at 1 asks for nothing when it is pressed down", async () => {
  for (const coords of [{ season: 1, episode: 1 }, { episode: 1 }]) {
    const p = await panel({ metaImdbId: "tt600", metaTitle: "Show", ...coords });
    try {
      p.calls[0].resolve([row("a")]);
      await p.flush();
      const key = listKeyShown;
      await React.act(async () => targetBar.onSeason(1));
      await React.act(async () => targetBar.onEpisode(1));
      await p.flush();
      assert.equal(p.calls.length, 1);
      assert.deepEqual([p.shown(), listKeyShown], [["a"], key]);
      await React.act(async () => targetBar.onSeason(2));
      await p.flush();
      assert.deepEqual([p.calls.length, p.calls.at(-1)!.query.season], [2, 2]);
    } finally {
      await p.dispose();
    }
  }
});

test("a search that was repeated stays in the cache as a late one", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    const look = async (title: string) => {
      const before = p.calls.length;
      await p.searchFor(title);
      for (const call of p.calls.slice(before)) call.resolve([row(title)]);
      await p.flush();
      return p.calls.length - before;
    };
    await look("Kept");
    for (let i = 0; i < 49; i++) await look(`Filler ${i}`);
    await p.searchFor("Kept");
    await p.pressSearch();
    p.calls.at(-1)!.resolve([row("Kept")]);
    await p.flush();
    await look("Newest");
    assert.equal(await look("Kept"), 0);
  } finally {
    await p.dispose();
  }
});

test("a new title shows that it is being searched until its first rows are there", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel({ metaImdbId: "tt700", metaTitle: "Loading" });
  const isSearching = () => /Searching/.test(document.body.textContent ?? "");
  try {
    assert.equal(isSearching(), true);
    p.calls[0].resolve([row("a")]);
    await p.flush();
    assert.equal(isSearching(), false);
    await p.pressSearch();
    assert.equal(isSearching(), true);
    p.calls[1].resolve([row("a")]);
    await p.flush();
    titleLookup = new Promise(() => {});
    await p.searchFor("Another");
    assert.equal(isSearching(), true, "the title is still being looked up");
  } finally {
    titleLookup = Promise.resolve([]);
    await p.dispose();
  }
});

test("a title picked before the addons are there shows what it waits for", async () => {
  addonList = new Promise(() => {});
  const p = await panel({ metaImdbId: "tt701", metaTitle: "Early" });
  try {
    const input: any = document.querySelector("input");
    const props = input[Object.keys(input).find((key) => key.startsWith("__reactProps$"))!];
    await React.act(async () => props.onFocus());
    await React.act(async () =>
      suggestions.onPick({ imdbId: "tt702", type: "movie", name: "Picked" }),
    );
    await p.flush();
    assert.equal(p.calls.length, 0);
    assert.match(document.body.textContent ?? "", /Loading subtitle addons/);
  } finally {
    addonList = Promise.resolve([]);
    await p.dispose();
  }
});

const goesBack = () => !!document.querySelector(`[aria-label="Back to what's playing"]`);
const animeShow = { metaImdbId: "tt800", metaTitle: "Long", season: 1, episode: 1000 };

test("the panel's buttons and a picked title find back to an anime counted without seasons", async () => {
  contextStore.publishSubtitleContext({ ...playing, searchEpisode: 1000 });
  const p = await panel(animeShow);
  try {
    await React.act(async () => targetBar.onSeason(2));
    await p.flush();
    assert.equal(goesBack(), true);
    await React.act(async () => targetBar.onSeason(1));
    await p.flush();
    const input: any = document.querySelector("input");
    const props = input[Object.keys(input).find((key) => key.startsWith("__reactProps$"))!];
    await React.act(async () => props.onFocus());
    await React.act(async () =>
      suggestions.onPick({ imdbId: "tt800", type: "series", name: "Long" }),
    );
    await p.flush();
    assert.deepEqual(
      p.calls.map(({ query }) => [query.season, query.episode, query.filename ?? null]),
      [
        [undefined, 1000, playing.filename],
        [2, 1000, null],
        [undefined, 1000, playing.filename],
        [undefined, 1000, playing.filename],
      ],
    );
    assert.equal(goesBack(), false);
  } finally {
    await p.dispose();
  }
});

test("a title typed with season 1 finds back to an anime counted without seasons", async (t) => {
  t.after(() => (typedEpisode = {}));
  contextStore.publishSubtitleContext({ ...playing, searchEpisode: 1000 });
  const p = await panel({ ...animeShow, metaImdbId: "" });
  try {
    typedEpisode = { title: "Long", season: 1, episode: 1000 };
    await p.searchFor("Long S01E1000");
    const { query } = p.calls[1];
    assert.deepEqual(
      [query.season, query.episode, query.filename],
      [undefined, 1000, playing.filename],
    );
    assert.equal(goesBack(), false);
    typedEpisode = { title: "Long", season: 2, episode: 1000 };
    await p.searchFor("Long S02E1000");
    assert.equal(p.calls[2].query.season, 2);
    assert.equal(goesBack(), true);
  } finally {
    await p.dispose();
  }
});

test("picking the title whose search still runs asks for it at once", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel({ metaImdbId: "tt801", metaTitle: "Running" });
  try {
    const input: any = document.querySelector("input");
    const props = input[Object.keys(input).find((key) => key.startsWith("__reactProps$"))!];
    await React.act(async () => props.onFocus());
    await React.act(async () =>
      suggestions.onPick({ imdbId: "tt801", type: "movie", name: "Running" }),
    );
    await p.flush();
    assert.equal(p.calls.length, 2);
  } finally {
    await p.dispose();
  }
});

test("a search by title asks Wyzie only while it is switched on", async (t) => {
  t.after(() => Object.assign(settings, { subProvidersEnabled: {}, wyzieApiKey: "" }));
  for (const wyzie of [undefined, false, true]) {
    Object.assign(settings, { subProvidersEnabled: { wyzie }, wyzieApiKey: "key" });
    const p = await panel({ metaTitle: `By title ${wyzie}` });
    try {
      assert.equal(p.calls[0].opts.providers?.wyzie, wyzie === true);
    } finally {
      await p.dispose();
    }
  }
});

test("the panel follows the providers' number after its buttons went there and back", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel({ metaImdbId: "tt802", metaTitle: "Show", season: 1, episode: 5 });
  try {
    for (const season of [2, 1]) {
      await React.act(async () => targetBar.onSeason(season));
      await p.flush();
    }
    assert.equal(goesBack(), false);
    await React.act(async () =>
      contextStore.publishSubtitleContext({ ...playing, searchSeason: 2, searchEpisode: 5 }),
    );
    await p.flush();
    const { season, episode, filename } = p.calls.at(-1)!.query;
    assert.deepEqual([season, episode, filename], [2, 5, playing.filename]);
    await React.act(async () => targetBar.onEpisode(6));
    await React.act(async () =>
      contextStore.publishSubtitleContext({ ...playing, searchSeason: 3, searchEpisode: 1 }),
    );
    await p.flush();
    assert.equal(p.calls.at(-1)!.query.episode, 6, "the person's own episode stays");
  } finally {
    await p.dispose();
  }
});

test("the list learns of a release group that the stream's labels name", async () => {
  contextStore.publishSubtitleContext(playing);
  const p = await panel();
  try {
    p.calls[0].resolve([row("a")]);
    await p.flush();
    await React.act(async () =>
      contextStore.publishSubtitleContext({ ...playing, releaseGroup: "CTRLHD" }),
    );
    await p.flush();
    assert.equal((listHints as { releaseGroup?: string }).releaseGroup, "CTRLHD");
    p.calls.at(-1)!.resolve([row("b")]);
    await p.flush();
    const titled = { ...playing, releaseGroup: "CTRLHD", labels: "Movie BluRay" };
    await React.act(async () => contextStore.publishSubtitleContext(titled));
    await p.flush();
    assert.equal((listHints as { labels?: string }).labels, "Movie BluRay");
  } finally {
    await p.dispose();
  }
});
