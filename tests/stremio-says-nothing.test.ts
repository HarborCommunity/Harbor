import assert from "node:assert/strict";
import test from "node:test";
import { stremioLibrary } from "./helpers/stremio-library";

const { library, libraryGetOneStrict, saveStremioBookmark } = await import("../src/lib/stremio.ts");
const { flushTitle, flushWriteQueue, notePlay } = await import("../src/lib/stremio-write-queue.ts");

const held = () => ({
  _id: "tt1",
  name: "One",
  type: "series",
  removed: false,
  temp: false,
  _mtime: "2026-01-02T00:00:00.000Z",
  state: { video_id: "tt1:1:3", watched: "tt1:1:3:3:some-ticks", timesWatched: 3 },
});

/** An account that takes what is written, and answers every question with `body`. */
function answering(body: string) {
  const account = stremioLibrary(held());
  const real = globalThis.fetch;
  globalThis.fetch = (async (address: string, init?: RequestInit) =>
    address.endsWith("/datastorePut") ? real(address, init) : new Response(body)) as typeof fetch;
  return { account, answersAgain: () => void (globalThis.fetch = real) };
}

for (const [what, body] of [
  ["nothing", ""],
  ["without a result", "{}"],
  ["with an empty result", '{"result":null}'],
]) {
  test(`an account that answers ${what} does not say that it has nothing`, async () => {
    const { account } = answering(body);
    await assert.rejects(library("made-up"));
    await assert.rejects(libraryGetOneStrict("made-up", "tt1"));
    await saveStremioBookmark("made-up", "tt1", { name: "One" });
    assert.deepEqual(account.items.get("tt1"), held());
  });

  test(`what is played while it answers ${what} takes nothing out of it`, async () => {
    const { account, answersAgain } = answering(body);
    notePlay("made-up", {
      id: "tt1",
      name: "One",
      poster: null,
      isAnime: false,
      isSeries: true,
      isEpisode: true,
      videoId: "tt1:1:4",
      at: new Date().toISOString(),
      positionMs: 600_000,
      durationMs: 3_000_000,
      failed: false,
      isOver: false,
      isFinale: false,
    });
    assert.equal(await flushTitle("made-up", "tt1", true), false);
    assert.deepEqual(account.items.get("tt1"), held());

    answersAgain();
    await flushWriteQueue();
    const { watched, timesWatched, timeOffset } = account.items.get("tt1")!.state;
    assert.deepEqual([watched, timesWatched, timeOffset], ["tt1:1:3:3:some-ticks", 3, 600_000]);
  });
}
