import assert from "node:assert/strict";
import test from "node:test";
import { stremioLibrary } from "./helpers/stremio-library.ts";

// Stremio keeps the titles that somebody has taken away as well. When one that was there a moment ago is
// missing in an answer all the same, it is no new title: a new record would go over its ticks and its place.
const { episodeFromVideoId, invalidateLibraryCache, library, libraryGetOneStrict } =
  await import("../src/lib/stremio.ts");
const { saveStremioBookmark } = await import("../src/lib/stremio-bookmark.ts");

const begun = (_id: string) => ({
  _id,
  name: "One",
  type: "series",
  removed: true,
  temp: true,
  _ctime: "2026-12-01T20:00:00.000Z",
  _mtime: "2026-12-20T20:00:00.000Z",
  state: { timeOffset: 600_000, duration: 3_000_000, watched: "tt1:1:3:3:eJwDAAAAAAE=" },
});

test("a title that the account had a moment ago keeps its ticks and its place", async () => {
  const account = stremioLibrary(begun("tt1"));
  await library("made-up");
  account.items.delete("tt1");
  // As after somebody has cleared the history of another title.
  invalidateLibraryCache();
  await assert.rejects(libraryGetOneStrict("made-up", "tt1"));
  await assert.rejects(saveStremioBookmark("made-up", "tt1", { type: "series", name: "One" }));
  assert.equal(account.writes, 0);
  // The next answer has it again: now it is added, with all it had.
  account.items.set("tt1", begun("tt1"));
  await saveStremioBookmark("made-up", "tt1", { type: "series", name: "One" });
  const { removed, state } = account.items.get("tt1")!;
  assert.deepEqual([removed, state.watched], [false, begun("tt1").state.watched]);
});

test("it holds up no other title that waits", async () => {
  const { cloudLibraryPut, flushWriteQueue } = await import("../src/lib/stremio-write-queue.ts");
  const account = stremioLibrary(begun("tt4"), begun("tt5"));
  await library("made-up");
  account.answers = false;
  const goesOn = { _mtime: "2026-12-28T20:00:00.000Z", state: { timeOffset: 900_000 } };
  for (const _id of ["tt4", "tt5"])
    await cloudLibraryPut("made-up", { ...begun(_id), ...goesOn } as never);
  account.answers = true;
  const missing = account.items.get("tt4")!;
  account.items.delete("tt4");
  await flushWriteQueue();
  assert.equal(account.items.has("tt4"), false);
  assert.equal(account.items.get("tt5")?.state.timeOffset, 900_000);
  account.items.set("tt4", missing);
  await flushWriteQueue();
  assert.equal(account.items.get("tt4")?.state.timeOffset, 900_000);
});

test("a title that the account never had is a new one", async () => {
  const account = stremioLibrary(begun("tt1"));
  await library("made-up");
  assert.equal(await libraryGetOneStrict("made-up", "tt2"), null);
  await saveStremioBookmark("made-up", "tt2", { type: "movie", name: "Two" });
  assert.equal(account.items.get("tt2")?.name, "Two");
});

test("another account has titles of its own", async () => {
  const account = stremioLibrary(begun("tt1"));
  await library("made-up");
  account.items.clear();
  assert.equal(await libraryGetOneStrict("somebody else", "tt1"), null);
  // And that one was only looked into: the first is still known.
  await assert.rejects(libraryGetOneStrict("made-up", "tt1"));
});

test("an answer without a list says nothing of a title", async () => {
  const account = stremioLibrary(begun("tt3"));
  const others = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) =>
    String(input).endsWith("/datastoreGet")
      ? Response.json({ result: null })
      : others(input, init)) as typeof fetch;
  await assert.rejects(saveStremioBookmark("made-up", "tt3", { type: "series", name: "One" }));
  assert.equal(account.writes, 0);
});

test("one entry that is no title takes none of the others with it", async () => {
  const account = stremioLibrary(begun("tt1"));
  account.items.set("nothing", null as never);
  const others = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (!String(input).endsWith("/datastoreGet")) {
      const ids = ["tt1", "nothing"].map((id) => [id, 1]);
      return Response.json({ result: String(input).endsWith("/datastoreMeta") ? ids : null });
    }
    return Response.json({ result: [null, begun("tt1")] });
  }) as typeof fetch;
  assert.deepEqual(
    (await library("made-up")).map(({ _id }) => _id),
    ["tt1"],
  );
  assert.equal((await libraryGetOneStrict("made-up", "tt1"))?._id, "tt1");
  globalThis.fetch = others;
});

test("a number where the episode belongs is no episode", () => {
  assert.equal(episodeFromVideoId(5 as never), null);
  assert.deepEqual(episodeFromVideoId("tt1:2:3"), { season: 2, episode: 3 });
});

/** What one question for a title is answered with, in place of what the account has. */
function answersWith(result: unknown) {
  const others = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) =>
    String(input).endsWith("/datastoreGet")
      ? Response.json({ result })
      : others(input, init)) as typeof fetch;
  return () => void (globalThis.fetch = others);
}

test("an answer with something else in the place of the title does not make it a new one", async () => {
  const account = stremioLibrary(begun("tt6"));
  for (const odd of [[null], [begun("tt9")]]) {
    const isOver = answersWith(odd);
    await assert.rejects(saveStremioBookmark("made-up", "tt6", { type: "series", name: "One" }));
    isOver();
  }
  assert.equal(account.writes, 0);
});

test("a title that Stremio names in its index is known, also when it does not send it", async () => {
  const account = stremioLibrary(begun("tt7"));
  const isOver = answersWith([]);
  await library("made-up");
  await assert.rejects(saveStremioBookmark("made-up", "tt7", { type: "series", name: "One" }));
  isOver();
  assert.equal(account.writes, 0);
});

test("a place that waits is not lost when the title is there again in the next answer", async () => {
  const { flushWriteQueue, notePlay } = await import("../src/lib/stremio-write-queue.ts");
  const account = stremioLibrary({ ...begun("tt8"), removed: true });
  await library("made-up");
  const play = { id: "tt8", name: "One", poster: null, isAnime: false, isSeries: false };
  const film = { ...play, isEpisode: false, videoId: "tt8", failed: false, isOver: false };
  const at = "2026-12-28T20:00:00.000Z";
  notePlay("made-up", { ...film, at, isFinale: false, positionMs: 900_000, durationMs: 3e6 });
  // Missing once, in the question for what waits.
  let asked = 0;
  const others = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) =>
    String(input).endsWith("/datastoreGet") && (asked += 1) === 1
      ? Response.json({ result: [] })
      : others(input, init)) as typeof fetch;
  await saveStremioBookmark("made-up", "tt8", { type: "movie", name: "One" }).catch(() => {});
  await flushWriteQueue();
  assert.equal(account.items.get("tt8")?.state.timeOffset, 900_000);
});

test("a title that was only looked at by itself is known too", async () => {
  const account = stremioLibrary(begun("tt11"));
  assert.ok(await libraryGetOneStrict("made-up", "tt11"));
  account.items.delete("tt11");
  await assert.rejects(saveStremioBookmark("made-up", "tt11", { type: "series", name: "One" }));
  assert.equal(account.writes, 0);
});
