import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { stopClock, turns } from "./helpers/flaky-service";

const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  localStorage: dom.window.localStorage,
  CustomEvent: dom.window.CustomEvent,
  StorageEvent: dom.window.StorageEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
});
const { createRoot } = await import("react-dom/client");
const { act } = await import("react");
const { applyAuthResult } = await import("../src/lib/theme-auth.ts");
const { rate } = await import("../src/lib/ratings/actions.ts");
const { getRating } = await import("../src/lib/ratings/store.ts");
const { importRatingsBulk } = await import("../src/lib/ratings/import/bulk.ts");
const { useRatingsSync } = await import("../src/lib/social/use-ratings-sync.ts");

const target = { itemKey: "tt1", mediaType: "movie" as const, title: "One" };
const START = Date.UTC(2026, 0, 1);
const HOUR = 3_600_000;

type Row = { itemKey: string; score: number; review: string; spoiler: boolean; at: string };

/**
 * A Harbor account that keeps ratings. The clock stands still, and the one of this PC runs an hour
 * ahead of the account's. `answers` false: no connection. `slow`: the next answer waits for it.
 */
function account(t: test.TestContext) {
  stopClock(t, window, START);
  localStorage.clear();
  const held = new Map<string, Row>();
  const state = { answers: true, slow: null as Promise<void> | null };
  const keep = (sent: Partial<Row> & { itemKey: string; score: number }) => {
    const at = new Date(Date.now() - HOUR).toISOString();
    const row = { spoiler: false, review: "", ...sent, at };
    held.set(row.itemKey, row);
    return row;
  };
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (!state.answers) throw new TypeError("Failed to fetch");
    const path = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (path.endsWith("/ratings/me")) return Response.json({ ratings: [...held.values()] });
    if (path.endsWith("/ratings/bulk")) {
      body.items.forEach((item: Row) => keep({ ...item, spoiler: false }));
      return Response.json({ written: body.items.length });
    }
    const row = keep(body);
    const { slow } = state;
    state.slow = null;
    await slow;
    return Response.json(row);
  }) as typeof fetch;
  applyAuthResult({ token: "made-up", user: { id: "me", handle: "me" } } as never);
  return {
    state,
    keep,
    /** The review and score there and on this PC. */
    both: (itemKey = target.itemKey) =>
      [held.get(itemKey), getRating(itemKey)].map(
        (r) => r && [r.score, r.review || "", !!r.spoiler],
      ),
  };
}

/** Harbor starts: the ratings of the account and of this PC are matched. */
async function harborStarts(t: test.TestContext, meanwhile = async () => {}) {
  const root = createRoot(document.getElementById("root")!);
  const Sync = () => {
    useRatingsSync();
    return null;
  };
  await act(async () => root.render(createElement(Sync)));
  await turns();
  await meanwhile();
  t.mock.timers.tick(5_000);
  await turns();
  await act(async () => root.unmount());
}

test("a new score alone leaves the written review alone", async (t) => {
  const me = account(t);
  await rate(target, 6, { review: "Too long.", spoiler: true });
  await rate(target, 8);
  assert.deepEqual(me.both(), [
    [8, "Too long.", true],
    [8, "Too long.", true],
  ]);
  await rate(target, 8, { review: "" });
  assert.deepEqual(me.both(), [
    [8, "", false],
    [8, "", false],
  ]);
});

test("ratings that are brought in from elsewhere leave the written reviews alone", async (t) => {
  const me = account(t);
  await rate(target, 6, { review: "Too long.", spoiler: true });
  await importRatingsBulk(
    [
      { ...target, score: 9 },
      { ...target, itemKey: "tt2", score: 5 },
    ],
    () => {},
  );
  assert.deepEqual(me.both(), [
    [9, "Too long.", true],
    [9, "Too long.", true],
  ]);
  assert.deepEqual(me.both("tt2"), [
    [5, "", false],
    [5, "", false],
  ]);
  await importRatingsBulk([{ ...target, score: 9, review: "Better the second time." }], () => {});
  assert.deepEqual(me.both()[0]?.slice(0, 2), [9, "Better the second time."]);
});

/** A rating of the account is changed here while there is no connection. */
async function ratedOffline(me: ReturnType<typeof account>) {
  await rate(target, 6, { review: "Too long." });
  me.state.answers = false;
  await assert.rejects(rate(target, 9, { review: "Better the second time." }));
  me.state.answers = true;
}

test("a rating that the account did not take yet is sent when Harbor starts again", async (t) => {
  const me = account(t);
  await ratedOffline(me);
  me.state.answers = false;
  await assert.rejects(rate({ ...target, itemKey: "tt2" }, 3));
  me.state.answers = true;
  await harborStarts(t);
  assert.deepEqual(me.both(), [
    [9, "Better the second time.", false],
    [9, "Better the second time.", false],
  ]);
  assert.equal(me.both("tt2")[0]?.[0], 3, "the account had no rating of this one");
  // Sent once: from here on it is the account's.
  me.keep({ ...target, score: 4 });
  await harborStarts(t);
  assert.deepEqual(me.both(), [
    [4, "", false],
    [4, "", false],
  ]);
});

test("a rating that is changed while the older one is on its way stays", async (t) => {
  const me = account(t);
  await ratedOffline(me);
  let arrive = () => {};
  me.state.slow = new Promise((done) => (arrive = done));
  await harborStarts(t, async () => {
    const newer = rate(target, 10);
    await turns();
    arrive();
    await newer;
    await turns();
  });
  assert.deepEqual(
    me.both().map((r) => r?.[0]),
    [10, 10],
  );
});

test("a change on another PC wins over an older one of this PC", async (t) => {
  const me = account(t);
  await importRatingsBulk([{ ...target, score: 6 }], () => {});
  me.keep({ ...target, score: 7 });
  await harborStarts(t);
  assert.equal(getRating("tt1")?.score, 7, "the account has had the one of this PC");

  await ratedOffline(me);
  t.mock.timers.tick(2 * HOUR);
  me.keep({ ...target, score: 8 });
  await harborStarts(t);
  assert.equal(getRating("tt1")?.score, 8, "the one of this PC is older");
});
