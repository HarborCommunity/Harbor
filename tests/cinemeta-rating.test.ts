// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import * as React from "react";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";

type Answer = { imdbRating?: string } | null;

/** The module with a Cinemeta that answers when the test says so. */
function cinemeta() {
  const waiting = new Map<string, { answer: (meta: Answer) => void; fail: () => void }>();
  const asked: string[] = [];
  const module = evaluateModule("src/lib/providers/cinemeta-rating.ts", {
    "@/lib/cinemeta": {
      meta: (_kind: string, id: string) =>
        new Promise<Answer>((answer, fail) => {
          asked.push(id);
          waiting.set(id, { answer, fail: () => fail(new Error("offline")) });
        }),
    },
    "@/lib/request-scheduler": {
      createRequestScheduler: () => ({
        schedule: (_key: string, task: () => Promise<unknown>) => task(),
      }),
    },
  });
  return { ...module, waiting, asked } as typeof module & {
    waiting: typeof waiting;
    asked: string[];
  };
}

/** What a card that waits for the title's rating was given, frame by frame. */
async function watch(
  id: string,
  run: (c: ReturnType<typeof cinemeta>, seen: unknown[], act: Act) => Promise<void>,
) {
  const c = cinemeta();
  const seen: unknown[] = [];
  function Card() {
    seen.push(c.useCinemetaRating(id));
    return null;
  }
  await withDomPage(async ({ render, act }) => {
    await render(React.createElement(Card));
    await run(c, seen, act);
  });
}
type Act = (run: () => void | Promise<void>) => Promise<void>;

test("a rating is unknown until Cinemeta has answered, and null when it has none", async () => {
  for (const [answer, rating] of [
    [{ imdbRating: "7.9" }, "7.9"],
    [{}, null],
    [null, null],
  ] as [Answer, string | null][]) {
    await watch("tt1", async (c, seen, act) => {
      await act(() => c.cinemetaRatingPrefetch("tt1", "movie"));
      assert.equal(seen.at(-1), undefined);
      await act(() => c.waiting.get("tt1")!.answer(answer));
      assert.equal(seen.at(-1), rating);
      assert.equal(c.cinemetaRatingCached("tt1"), rating);
    });
  }
  await watch("tt1", async (c, seen, act) => {
    await act(() => c.cinemetaRatingPrefetch("tt1", "movie"));
    await act(() => c.waiting.get("tt1")!.fail());
    assert.equal(seen.at(-1), null);
  });
});

test("nobody waits longer than five seconds, but a late rating still counts", async (t: {
  mock: { timers: { enable(o: { apis: string[] }): void; tick(ms: number): void } };
}) => {
  await watch("tt1", async (c, seen, act) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await act(() => c.cinemetaRatingPrefetch("tt1", "movie"));
    await act(() => t.mock.timers.tick(4999));
    assert.equal(seen.at(-1), undefined);
    await act(() => t.mock.timers.tick(1));
    assert.equal(seen.at(-1), null);
    // The request goes on; no second one is made for it.
    await act(() => c.cinemetaRatingPrefetch("tt1", "movie"));
    assert.deepEqual(c.asked, ["tt1"]);
    await act(() => c.waiting.get("tt1")!.answer({ imdbRating: "7.9" }));
    assert.equal(seen.at(-1), "7.9");
  });
});

test("an answer in time is not taken back when the five seconds are over", async (t: {
  mock: { timers: { enable(o: { apis: string[] }): void; tick(ms: number): void } };
}) => {
  await watch("tt1", async (c, seen, act) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await act(() => c.cinemetaRatingPrefetch("tt1", "movie"));
    await act(() => c.waiting.get("tt1")!.answer({ imdbRating: "7.9" }));
    await act(() => t.mock.timers.tick(10_000));
    assert.equal(seen.at(-1), "7.9");
  });
});
