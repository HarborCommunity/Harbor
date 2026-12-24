// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import * as React from "react";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";

type Shown = { cardBadges: { kind: string; source?: string; value: string | number }[] };
type Card = {
  meta?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  /** What the session's look-ups have answered before the card is drawn. */
  known?: Record<string, number | null>;
  answer?: () => Promise<number | null>;
  imdbId?: string;
  animeImdbId?: string;
  animeRating?: string;
};

/** Draws a card's score hook in a page; `shown` holds what each render returned. */
async function card(given: Card, run: (c: ReturnType<typeof tools>) => Promise<void> | void) {
  const shown: Shown[] = [];
  const asked: string[] = [];
  const settled: (() => void)[] = [];
  const { useCardScoreState } = evaluateModule("src/components/use-card-score-state.ts", {
    "@/lib/providers/omdb": { useOmdbScores: () => null, omdbPrefetch: async () => null },
    "@/lib/providers/cinemeta-rating": {
      useCinemetaRating: () => undefined,
      cinemetaRatingPrefetch: () => {},
    },
    "@/lib/providers/mdblist-batch": {
      useMdblistCardScores: () => null,
      mdblistCardPrefetch: () => {},
    },
    "@/lib/providers/tmdb": {
      tmdbIdFromImdb: async () => null,
      tmdbImdbId: async () => null,
      useTmdbVote: () => undefined,
    },
    "@/lib/providers/rpdb": { needsImdbForPoster: () => false, needsTmdbForPoster: () => false },
    "@/lib/simkl/ratings": {
      useSimklCardScores: () => ({ score: null }),
      useSimklCardScoresByAnimeId: () => ({ score: null }),
    },
    "@/lib/providers/harbor-imdb": {
      harborImdbTitle: (tt: string) => {
        asked.push(tt);
        return given.answer?.() ?? Promise.resolve(null);
      },
      harborImdbTitleCached: (tt: string) => given.known?.[tt],
    },
    "@/lib/card-anime": { isCardAnimeId: (id: string) => id.startsWith("kitsu:") },
    "@/lib/visibility": {
      observe: () => () => {},
      observeSettled: (_element: Element, task: () => void) => {
        settled.push(task);
        return () => {};
      },
    },
    "@/components/profiled": {
      useProfiledEffect: (_id: string, run: React.EffectCallback, deps: React.DependencyList) =>
        React.useEffect(run, deps),
    },
    "@/lib/request-scheduler": {
      createRequestScheduler: () => ({
        schedule: (_key: string, task: () => Promise<unknown>) => task(),
      }),
    },
    "@/lib/scroll-activity": { runAfterScroll: (task: () => void) => task() },
  });
  const settings = {
    showImdbBadge: true,
    showMalBadge: true,
    animeCardRating: "mal",
    ...given.settings,
  };
  const meta = { id: "tmdb:movie:1", type: "movie", name: "Dune", ...given.meta };
  function Card() {
    const cardRef = React.useRef<HTMLDivElement>(null);
    const imdbId = "imdbId" in given ? given.imdbId : "tt1";
    const { animeImdbId, animeRating } = given;
    shown.push(useCardScoreState({ meta, settings, imdbId, animeImdbId, animeRating, cardRef }));
    return React.createElement("div", { ref: cardRef });
  }
  const tools = (act: (run: () => void | Promise<void>) => Promise<void>) => ({
    shown,
    asked,
    score: () => shown.at(-1)?.cardBadges[0]?.value,
    /** The card has come to rest in the window: its look-ups start. */
    settle: () => act(async () => settled.splice(0).forEach((task) => task())),
  });
  await withDomPage(async ({ render, act }) => {
    await render(React.createElement(Card));
    await run(tools(act));
  });
}

test("a rating this session knows is there from the first frame, without a look-up", async () => {
  await card({ known: { tt1: 8.5 } }, async (c) => {
    assert.deepEqual(c.shown[0].cardBadges, [{ kind: "rating", source: "imdb", value: "8.5" }]);
    assert.equal(c.shown.length, 1);
    await c.settle();
    assert.deepEqual(c.asked, []);
  });
});

test("an unknown rating is looked up once the card has come to rest", async () => {
  await card({ answer: async () => 8 }, async (c) => {
    assert.equal(c.score(), undefined);
    assert.deepEqual(c.asked, []);
    await c.settle();
    assert.deepEqual(c.asked, ["tt1"]);
    assert.equal(c.score(), "8.0");
  });
});

test("a title known to have no rating is not looked up again", async () => {
  await card({ known: { tt1: null } }, async (c) => {
    await c.settle();
    assert.deepEqual(c.asked, []);
    assert.equal(c.score(), undefined);
  });
});

test("a card that brings its own IMDb rating keeps it", async () => {
  const meta = { id: "tt1", imdbRating: "7.9" };
  await card({ meta, known: { tt1: 8.5 } }, async (c) => {
    await c.settle();
    assert.deepEqual(c.asked, []);
    assert.deepEqual([...new Set(c.shown.map((s) => s.cardBadges[0]?.value))], ["7.9"]);
  });
});

test("with the IMDb badge off no rating is shown, nor asked for", async () => {
  for (const known of [{ tt1: 8.5 }, {}]) {
    await card({ settings: { showImdbBadge: false }, known }, async (c) => {
      await c.settle();
      assert.deepEqual(c.asked, []);
      assert.deepEqual(c.shown.at(-1)?.cardBadges, []);
    });
  }
});

test("an anime's known IMDb rating is used only where IMDb is chosen for anime", async () => {
  const anime = {
    meta: { id: "kitsu:1", type: "series", imdbRating: "8.1" },
    known: { tt2: 8.5 },
    imdbId: undefined,
    animeImdbId: "tt2",
    animeRating: "8.1",
  };
  await card({ ...anime, settings: { animeCardRating: "imdb" } }, (c) => {
    assert.deepEqual(c.shown[0].cardBadges, [{ kind: "rating", source: "imdb", value: "8.5" }]);
  });
  await card({ ...anime, known: {} }, async (c) => {
    await c.settle();
    assert.deepEqual(c.asked, []);
    assert.deepEqual(c.shown[0].cardBadges, [{ kind: "rating", source: "mal", value: "8.1" }]);
  });
});
