import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as React from "react";
import ts from "typescript";
import { createEpisodeProgressSnapshot, getEpisodeProgress } from "../src/lib/episode-progress.ts";
import * as episodeAbsolute from "../src/lib/episode-absolute.ts";
import * as manualWatched from "../src/lib/manual-watched.ts";
import { clearResume, readResumeEntry, saveResumeMs } from "../src/lib/resume.ts";
import * as spoilers from "../src/lib/spoilers.ts";
import * as groups from "../src/views/detail/episode-groups.ts";
import { runtimeMinutes } from "../src/views/detail/episode-heatmap-utils.ts";
import { startsInTheMiddle } from "../src/views/detail/left-in-the-middle.ts";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";

const kept = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  removeItem: (key: string) => void kept.delete(key),
};

const MIN = 60_000;
const nothing = () => null;

type Seen = { number: number; ratio: number; watched: boolean };

async function show(
  layout: "grid" | "strip" | "list",
  meta: Record<string, unknown>,
  videos: Record<string, unknown>[],
  props: Record<string, unknown> = {},
  /** What happens next on the same page; each step ends in a new render with its props. */
  then: (() => Record<string, unknown>)[] = [],
): Promise<{ seen: Seen[]; lines: string[]; reads: number }> {
  const seen: Seen[] = [];
  let reads = 0;
  const Card = ({ g, progress }: any) => {
    seen.push({ number: g.number, ratio: progress.ratio, watched: progress.watched });
    return null;
  };
  const { CinemetaEpisodes } = evaluateModule("src/views/detail/cinemeta-episodes.tsx", {
    react: React,
    "react-dom": { createPortal: nothing },
    "lucide-react": { Check: nothing, ChevronDown: nothing },
    "@/components/icons/play-filled": { Play: nothing },
    "@/components/episode-release-countdown": { EpisodeReleaseCountdown: nothing },
    "@/components/episode-watched-menu": { EpisodeWatchedMenu: nothing },
    "@/components/poster": { Poster: nothing },
    "@/components/drag-strip": { DragStrip: ({ children }: any) => children },
    "@/lib/manual-watched": manualWatched,
    "@/lib/active-profile-id": { isNuvioProviderActive: () => false },
    "@/lib/settings": {
      useSettings: () => ({ settings: { episodeLayout: layout }, update() {} }),
    },
    "@/lib/spoilers": spoilers,
    "@/lib/local-library/use-series-play": { useLocalAwareSeriesPlay: () => nothing },
    "@/lib/i18n": { useT: () => (key: string) => key },
    "@/lib/episode-progress": {
      createEpisodeProgressSnapshot: () => {
        reads += 1;
        return createEpisodeProgressSnapshot();
      },
      getEpisodeProgress,
      resumeDefaultSeason: () => 1,
    },
    "@/lib/episode-absolute": episodeAbsolute,
    "@/lib/season-view-pref": { getViewedSeason: () => 1, setViewedSeason() {} },
    "@/lib/providers/tmdb/tmdb-client": { effectiveTmdbLanguage: () => "en" },
    "@/lib/season-name": { seasonPill: nothing },
    "./episode-download-button": { EpisodeDownloadButton: nothing },
    "./episode-reviews-dialog": { EpisodeReviewsButton: nothing },
    "./episode-grid": {
      EpisodeGrid: ({ episodes, progressFor }: any) =>
        episodes.map((g: any) =>
          React.createElement(Card, { key: g.key, g, progress: progressFor(g) }),
        ),
    },
    "./episode-grid-card": { EpisodeGridCard: Card },
    "./episode-heatmap-jump": { HEATMAP_JUMP_EXPIRY_MS: 1, scrollToHeatmapEpisode: () => false },
    "./episode-heatmap-utils": { runtimeMinutes },
    "./season-explorer": { SeasonExplorer: nothing },
    "./use-season-explorer": {
      useSeasonExplorerView: () => ({ items: [], details: new Map() }),
    },
    "./season-stepper": { SeasonStepper: ({ children }: any) => children },
    "./use-episode-auto-scroll": { useEpisodeAutoScroll: () => () => {} },
    "./episode-layout-toggle": { EpisodeLayoutToggle: nothing },
    "./helpers": { isUpcomingDate: () => false },
    "./episode-rating-badge": { EpisodeRatingBadge: nothing },
    "./use-episode-imdb-ratings": { useEpisodeImdbRatings: () => new Map() },
    "./episode-groups": groups,
  });
  let lines: string[] = [];
  await withDomPage(async ({ render, document }) => {
    const fixed = {
      meta: { type: "series", name: "Show", ...meta },
      videos,
      scrollRef: { current: null },
    };
    await render(React.createElement(CinemetaEpisodes, { ...fixed, ...props }));
    for (const step of then)
      await render(React.createElement(CinemetaEpisodes, { ...fixed, ...props, ...step() }));
    lines = [...document.querySelectorAll<HTMLElement>("[data-episode-progress]")].map(
      (line) => line.style.width,
    );
  });
  // Effects may draw the cards twice; the last round is what stands there.
  return { seen: seen.slice(-videos.length), lines, reads };
}

const three = [1, 2, 3].map((episode) => ({ season: 1, episode, name: `Part ${episode}` }));
for (const layout of ["grid", "strip"] as const) {
  test(`${layout}: an episode left in the middle carries how far it was seen`, async () => {
    const id = `tt10-${layout}`;
    saveResumeMs(id, 12 * MIN, 1, 2);
    const { seen } = await show(layout, { id, runtime: "48 min" }, three);
    assert.deepEqual(seen, [
      { number: 1, ratio: 0, watched: false },
      { number: 2, ratio: 0.25, watched: false },
      { number: 3, ratio: 0, watched: false },
    ]);
  });
}

test("the episode's own length counts before the show's", async () => {
  saveResumeMs("tt11", 12 * MIN, 1, 1);
  const { seen } = await show("grid", { id: "tt11", runtime: "48 min" }, [
    { ...three[0], runtime: 24 },
  ]);
  assert.equal(seen[0].ratio, 0.5);
});

test("the length the page shows is enough", async () => {
  saveResumeMs("tt16", 12 * MIN, 1, 1);
  const { seen } = await show("grid", { id: "tt16" }, three, { runtime: "48 min" });
  assert.equal(seen[0].ratio, 0.25);
});

test("without any length there is no line to draw", async () => {
  saveResumeMs("tt12", 12 * MIN, 1, 1);
  assert.equal((await show("grid", { id: "tt12" }, three)).seen[0].ratio, 0);
});

test("a spot kept under the IMDb number is found too", async () => {
  saveResumeMs("tt13", 12 * MIN, 1, 1);
  const { seen } = await show("grid", { id: "addon:13", runtime: "48 min" }, three, {
    imdbId: "tt13",
  });
  assert.equal(seen[0].ratio, 0.25);
});

test("a seen episode stays seen", async () => {
  saveResumeMs("tt14", 12 * MIN, 1, 1);
  const { seen } = await show("grid", { id: "tt14", runtime: "48 min" }, three, {
    stremioWatched: new Set(["1:1"]),
  });
  assert.deepEqual(seen[0], { number: 1, ratio: 1, watched: true });
});

test("the list draws the line for the unfinished episode only", async () => {
  saveResumeMs("tt15", 12 * MIN, 1, 2);
  saveResumeMs("tt15", 12 * MIN, 1, 1);
  const { lines } = await show("list", { id: "tt15", runtime: "48 min" }, three, {
    stremioWatched: new Set(["1:1"]),
  });
  assert.deepEqual(lines, ["25%"]);
});

test("the saved positions are read once, and again when the page comes back", async () => {
  const meta = { id: "tt17", runtime: "48 min" };
  const same = () => ({ pageActive: true });
  const still = await show("grid", meta, three, { pageActive: true }, [same, same, same]);
  assert.equal(still.reads, 1);

  const { seen } = await show("grid", meta, three, { pageActive: true }, [
    () => ({ pageActive: false }),
    () => {
      // The player saves without a signal and closes.
      saveResumeMs("tt17", 24 * MIN, 1, 2);
      return { pageActive: true };
    },
  ]);
  assert.equal(seen[1].ratio, 0.5);
});

test("marking an episode as seen reads them again", async () => {
  const meta = { id: "tt18", runtime: "48 min" };
  const { reads } = await show("grid", meta, three, {}, [
    () => {
      manualWatched.setManualWatched("tt18", 1, 1, true);
      return {};
    },
  ]);
  assert.equal(reads, 2);
});

// The Play button of a film.
const ON = { resumePlayback: true, resumePrompt: false };

test("a film goes on in the middle when the player would start there", () => {
  assert.equal(startsInTheMiddle(null, ON), false);
  assert.equal(startsInTheMiddle({ ms: 20 * MIN }, ON), true);
  // The player starts from zero up to five seconds in.
  assert.equal(startsInTheMiddle({ ms: 5_000 }, ON), false);
  assert.equal(startsInTheMiddle({ ms: 5_001 }, ON), true);
  assert.equal(startsInTheMiddle({ ms: 20 * MIN }, { ...ON, resumePlayback: false }), false);
});

const detailFile = ts.createSourceFile(
  "detail.tsx",
  readFileSync("src/views/detail.tsx", "utf8"),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
let labelCode = "";
(function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(detailFile) === "smartPlayLabel")
    labelCode = node.initializer!.getText(detailFile);
  ts.forEachChild(node, visit);
})(detailFile);

function label(context: Record<string, unknown>): string {
  assert.ok(labelCode, "the label of the Play button was found");
  const all: Record<string, unknown> = {
    inSession: false,
    liveContext: null,
    isSeries: false,
    lastPlay: null,
    animeResumeTarget: undefined,
    settings: ON,
    readResumeEntry,
    startsInTheMiddle,
    t: (key: string) => key,
    ...context,
  };
  const code = ts.transpileModule(`return (${labelCode});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return new Function(...Object.keys(all), code)(...Object.values(all));
}

test("the Play button of a film says Resume while it is left in the middle", () => {
  const meta = { id: "tt20", type: "movie" };
  assert.equal(label({ meta }), "Play");
  saveResumeMs("tt20", 20 * MIN);
  assert.equal(label({ meta }), "Resume");
  assert.equal(label({ meta, inSession: true }), "Play Together");
  assert.equal(label({ meta, settings: { ...ON, resumePlayback: false } }), "Play");
  clearResume("tt20");
  assert.equal(label({ meta }), "Play");
});

test("a series keeps its own words", () => {
  const meta = { id: "tt21", type: "series" };
  saveResumeMs("tt21", 20 * MIN);
  assert.equal(label({ meta, isSeries: true }), "Play");
  assert.equal(
    label({ meta, isSeries: true, lastPlay: { season: 5, episode: 5 } }),
    "Resume S{s}:E{e}",
  );
});
