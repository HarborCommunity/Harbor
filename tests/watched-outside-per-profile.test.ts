import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule, withDomPage, type DomPage } from "./helpers/module-dom.ts";

/** What Trakt and Simkl call watched, with one account for each profile. */
async function outside(page: DomPage) {
  const profile = { id: "first" };
  const waiting: Array<(keys: string[]) => void> = [];
  const known = evaluateModule("src/lib/feed/external-watched.ts", {
    "@/lib/active-profile-id": { activeProfileId: () => profile.id },
    "@/lib/trakt/history": {
      fetchWatchedKeySet: () =>
        new Promise((resolve) => void waiting.push((keys) => resolve(new Set(keys)))),
    },
    "@/lib/simkl/history": { fetchWatchedHistory: async () => [] },
  });
  return {
    ids: () => known.externalWatchedIds() as Set<string>,
    said: (listener: () => void) => known.subscribeExternalWatched(listener),
    ask: () => known.prewarmExternalWatched() as Promise<void>,
    answers: waiting,
    open(id: string) {
      profile.id = id;
      page.window.dispatchEvent(new page.window.Event("harbor:active-profile-changed"));
    },
  };
}

const withPage = (run: (known: Awaited<ReturnType<typeof outside>>) => Promise<void>) => () =>
  withDomPage(async (page) => {
    const g = globalThis as Record<string, unknown>;
    const before = g.localStorage;
    g.localStorage = page.window.localStorage;
    try {
      await run(await outside(page));
    } finally {
      g.localStorage = before;
    }
  });

test(
  "a film one profile has watched on Trakt is not watched in another profile",
  withPage(async ({ ids, ask, answers, open, said }) => {
    const first = ask();
    answers[0](["imdb:tt1"]);
    await first;
    assert.deepEqual([...ids()], ["tt1"]);
    let told = 0;
    said(() => (told += 1));
    open("second");
    assert.equal(told, 1, "an open page hears of it");
    assert.deepEqual([...ids()], []);
    assert.equal(ids(), ids(), "the same set as long as nothing changes");
    open("first");
    assert.deepEqual([...ids()], ["tt1"], "and it is still there for the first one");
  }),
);

test(
  "an answer for the profile before is not kept for the new one, which asks for itself",
  withPage(async ({ ids, ask, answers, open }) => {
    const first = ask();
    open("second");
    const second = ask();
    assert.equal(answers.length, 2);
    answers[0](["imdb:tt1"]);
    await first;
    assert.deepEqual([...ids()], []);
    const again = ask();
    assert.equal(answers.length, 2, "one question at a time for each profile");
    answers[1](["imdb:tt2"]);
    await Promise.all([second, again]);
    assert.deepEqual([...ids()], ["tt2"]);
  }),
);

test(
  "an answer that comes after another profile has opened is kept for neither",
  withPage(async ({ ids, ask, answers, open }) => {
    open("second");
    const own = ask();
    answers[0](["imdb:tt2"]);
    await own;
    open("first");
    const late = ask();
    open("second");
    answers[1](["imdb:tt1"]);
    await late;
    assert.deepEqual([...ids()], ["tt2"]);
    open("first");
    assert.deepEqual([...ids()], []);
  }),
);
