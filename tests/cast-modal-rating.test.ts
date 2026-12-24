// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import * as React from "react";
import { LATER, cacheParts } from "./helpers/flaky-service.ts";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";

type Answer = () => Promise<{ ok: boolean; json: () => Promise<{ rating: number }> }>;

const rated = (rating: number) => async () => ({ ok: true, json: async () => ({ rating }) });
const timeOut = async () => {
  throw new DOMException("The operation timed out.", "TimeoutError");
};

/** The score hook of the player's cast window, over the real rating look-up. */
async function castWindow(
  given: { ratings: Answer[]; ids?: (string | null)[] },
  run: (window: {
    /** Opens a card for this title and gives the scores it showed, first frame first. */
    card: (id: string) => Promise<(string | null)[]>;
    asked: string[];
  }) => Promise<void>,
) {
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    asked.push(url.split("/").at(-1)!);
    return given.ratings.shift()!();
  }) as unknown as typeof fetch;
  try {
    const ratings = evaluateModule("src/lib/providers/harbor-imdb.ts", {
      "@/lib/metadata-policy": { addonOnlyMetadata: () => false },
      ...cacheParts,
      "@/lib/config/endpoints": { HARBOR_API_BASE: "https://harbor.test" },
      "@/lib/safe-fetch": {},
      "@/lib/providers/csm": {},
    });
    const known = new Map<string, string | null>();
    const { useCardImdb } = evaluateModule("src/components/player/cast-modal/use-card-imdb.ts", {
      "@/lib/providers/harbor-imdb": ratings,
      "@/lib/providers/tmdb": {
        tmdbImdbCached: (id: string) => (id.startsWith("tt") ? id : known.get(id)),
        tmdbImdbId: async (_key: string, id: string) => {
          if (id.startsWith("tt")) return id;
          const answer = given.ids!.shift()!;
          known.set(id, answer);
          return answer;
        },
      },
      "@/lib/settings": { useSettings: () => ({ settings: { tmdbKey: "key" } }) },
    });
    await withDomPage(async ({ render }) => {
      const card = async (id: string) => {
        const shown: (string | null)[] = [];
        function Card() {
          shown.push(useCardImdb({ id }).imdb);
          return null;
        }
        await render(React.createElement(Card));
        return shown;
      };
      await run({ card, asked });
    });
  } finally {
    globalThis.fetch = realFetch;
  }
}

test("a rating that did not arrive in time is asked for again a minute later", async (t: any) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  await castWindow({ ratings: [timeOut, rated(8.5)] }, async ({ card, asked }) => {
    assert.equal((await card("tt1")).at(-1), null);
    assert.equal((await card("tt1")).at(-1), null);
    t.mock.timers.tick(LATER);
    assert.equal((await card("tt1")).at(-1), "8.5");
    assert.deepEqual(asked, ["tt1", "tt1"]);
  });
});

test("an IMDb id that TMDB did not give in time is asked for again too", async () => {
  await castWindow({ ratings: [rated(7)], ids: [null, "tt2"] }, async ({ card, asked }) => {
    assert.equal((await card("tmdb:movie:2")).at(-1), null);
    assert.equal((await card("tmdb:movie:2")).at(-1), "7.0");
    assert.deepEqual(asked, ["tt2"]);
  });
});

test("a rating Harbor knows is there from the first frame, without a request", async () => {
  await castWindow({ ratings: [rated(6.9)] }, async ({ card, asked }) => {
    await card("tt3");
    assert.deepEqual([...new Set(await card("tt3"))], ["6.9"]);
    assert.deepEqual(asked, ["tt3"]);
  });
});
