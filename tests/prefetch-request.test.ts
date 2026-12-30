import assert from "node:assert/strict";
import test from "node:test";
import {
  clearPrefetchedRequests,
  NOT_NEEDED,
  prefetchRequest,
} from "../src/lib/streams/prefetch-request.ts";

test("foreground adopts an unfinished prefetch despite background cancellation", async () => {
  clearPrefetchedRequests();
  let finish!: (value: string[]) => void;
  let calls = 0;
  const load = async () => {
    calls++;
    return new Promise<string[]>((resolve) => {
      finish = resolve;
    });
  };
  const usable = (value: string[]) => value.length > 0;
  const background = new AbortController();
  const first = prefetchRequest("episode", background.signal, true, load, usable);
  await Promise.resolve();
  const next = prefetchRequest("episode", new AbortController().signal, false, load, usable);
  background.abort();
  await assert.rejects(first);
  finish(["source"]);
  assert.deepEqual(await next, ["source"]);
  assert.equal(calls, 1);
  clearPrefetchedRequests();
});

test("a request that is not needed any more goes on for somebody else who waits for it", async () => {
  clearPrefetchedRequests();
  const seen: AbortSignal[] = [];
  let finish!: (value: string[]) => void;
  const load = (signal: AbortSignal) => {
    seen.push(signal);
    return new Promise<string[]>((resolve) => (finish = resolve));
  };
  const leaving = new AbortController();
  const first = prefetchRequest("episode", leaving.signal, true, load, any);
  const other = prefetchRequest("episode", new AbortController().signal, true, load, any);
  await Promise.resolve();
  leaving.abort(NOT_NEEDED);
  await assert.rejects(first);
  assert.equal(seen[0].aborted, false);
  finish(["source"]);
  assert.deepEqual(await other, ["source"]);
  assert.equal(seen.length, 1);
  clearPrefetchedRequests();
});

test("a request that somebody takes over within a second is not stopped", async (t) => {
  clearPrefetchedRequests();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const seen: AbortSignal[] = [];
  let finish!: (value: string[]) => void;
  const load = (signal: AbortSignal) => {
    seen.push(signal);
    return new Promise<string[]>((resolve) => (finish = resolve));
  };
  const before = new AbortController();
  const first = prefetchRequest("episode", before.signal, true, load, any);
  await Promise.resolve();
  before.abort();
  await assert.rejects(first);
  const next = prefetchRequest("episode", new AbortController().signal, false, load, any);
  t.mock.timers.tick(1000);
  assert.equal(seen[0].aborted, false);
  finish(["source"]);
  assert.deepEqual(await next, ["source"]);
  assert.equal(seen.length, 1);
  clearPrefetchedRequests();
});

test("empty prefetch answers and expired answers are queried again", async () => {
  clearPrefetchedRequests();
  let calls = 0;
  const load = async () => {
    calls++;
    return calls === 1 ? [] : ["source"];
  };
  const usable = (value: string[]) => value.length > 0;
  const signal = new AbortController().signal;
  await prefetchRequest("episode", signal, true, load, usable);
  await prefetchRequest("episode", signal, true, load, usable);
  assert.equal(calls, 2);
  const original = Date.now;
  try {
    const now = Date.now();
    Date.now = () => now + 91_000;
    await prefetchRequest("episode", signal, false, load, usable);
    assert.equal(calls, 3);
  } finally {
    Date.now = original;
    clearPrefetchedRequests();
  }
});

const filled = (value: string[]) => value.length > 0;
const any = () => true;

test("an empty answer is kept when one of those who wait for it can use it", async () => {
  for (const [first, second] of [
    [filled, any],
    [any, filled],
  ]) {
    clearPrefetchedRequests();
    let calls = 0;
    const load = async () => {
      calls++;
      return [] as string[];
    };
    const { signal } = new AbortController();
    await Promise.all([
      prefetchRequest("episode", signal, true, load, first),
      prefetchRequest("episode", signal, true, load, second),
    ]);
    assert.deepEqual(await prefetchRequest("episode", signal, false, load, filled), []);
    assert.equal(calls, 1);
  }
  clearPrefetchedRequests();
});

test("a kept empty answer is asked for again by a prefetch that cannot use it", async () => {
  clearPrefetchedRequests();
  let calls = 0;
  const load = async () => {
    calls++;
    return calls === 1 ? [] : ["source"];
  };
  const { signal } = new AbortController();
  assert.deepEqual(await prefetchRequest("episode", signal, true, load, any), []);
  assert.deepEqual(await prefetchRequest("episode", signal, true, load, filled), ["source"]);
  assert.deepEqual(await prefetchRequest("episode", signal, false, load, filled), ["source"]);
  assert.equal(calls, 2);
  clearPrefetchedRequests();
});

test("early answers of many addons are all there for the search that takes them over", async () => {
  clearPrefetchedRequests();
  const asked: string[] = [];
  const { signal } = new AbortController();
  const ask = (key: string, early: boolean) =>
    prefetchRequest(key, signal, early, async () => (asked.push(key), [] as string[]), any);
  const own = Array.from({ length: 24 }, (_, n) => `own ${n}`);
  await Promise.all(own.map((key) => ask(key, true)));
  await Promise.all(own.flatMap((key) => [ask(`imdb ${key}`, false), ask(key, false)]));
  assert.equal(asked.filter((key) => key.startsWith("own")).length, own.length);
  clearPrefetchedRequests();
});
