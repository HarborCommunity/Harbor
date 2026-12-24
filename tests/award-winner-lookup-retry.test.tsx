import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import test from "node:test";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";
import { LATER, flaky } from "./helpers/flaky-service.ts";

const KEY = "harbor.anime_awards.metas.v6";
const found = { id: "mal:1", type: "series", name: "Show", poster: "p" };

test("an award winner that could not be looked up is looked up again", (t) =>
  withDomPage(async ({ render, act, window }) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
    Object.assign(window, { requestIdleCallback: (run: () => void) => window.setTimeout(run, 0) });
    const g = globalThis as Record<string, unknown>;
    const was = g.localStorage;
    g.localStorage = window.localStorage;
    t.after(() => (g.localStorage = was));
    window.localStorage.setItem(KEY, JSON.stringify({ show: null, kept: found }));

    const jikan = flaky(new Error("offline"), [found]);
    const wins = new Map([["show", { title: "Show", year: 2020, isAOTY: false }]]);
    const { useCrunchyrollAwardMetas } = evaluateModule("src/lib/use-crunchyroll-award-metas.ts", {
      "@/lib/anime-awards": {
        animeAwardId: () => null,
        awardFranchiseKey: (name: string) => name.toLowerCase(),
        invalidateAnimeAwardSynonyms: () => {},
        stripAwardSequelNumber: (name: string) => name,
        uniqueWinnerFranchisesAcrossSources: () => wins,
      },
      "@/lib/providers/jikan": {
        jikanSearchByTitle: jikan.fetch,
        stripFranchiseSuffix: (name: string) => name,
      },
    });
    let shown = 0;
    const Page = () => {
      shown = useCrunchyrollAwardMetas().length;
      return null;
    };
    let visits = 0;
    const visit = async () => {
      await render(<Page key={(visits += 1)} />);
      await act(() => wait(30));
      return shown;
    };
    assert.equal(await visit(), 0);
    assert.equal(jikan.asked.length, 1, "a none from an earlier start is asked for again");
    assert.equal(await visit(), 0);
    assert.equal(jikan.asked.length, 1, "not again within the minute");

    t.mock.timers.tick(LATER);
    assert.equal(await visit(), 1);
  }));
