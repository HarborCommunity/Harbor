import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

// Something on this PC that no version of Harbor writes, for example after a crash. One such entry takes
// neither its page with it nor the whole ones beside it.
const dom = new JSDOM("", { url: "http://localhost" });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  localStorage: dom.window.localStorage,
  CustomEvent: dom.window.CustomEvent,
  Event: dom.window.Event,
});
const ME = "p_a1_b1";
localStorage.setItem(
  "harbor.profiles.v1",
  JSON.stringify({ activeId: ME, profiles: [{ id: ME, name: "Robin", isPrimary: true }] }),
);
const keep = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const beside = (whole: object) => ({ x: null, y: {}, ...whole });

test("channels one has watched", async () => {
  keep(
    "harbor.iptv.stats.v1",
    beside({
      "a::1": {
        id: "a::1",
        name: "One",
        url: "https://a.example/1",
        sourceId: "a",
        count: 2,
        lastAt: 5,
      },
    }),
  );
  const { recentChannels, topChannels } = await import("../src/lib/iptv/channel-stats.ts");
  assert.deepEqual(
    recentChannels(5).map(({ id }) => id),
    ["a::1"],
  );
  assert.deepEqual(
    topChannels(5).map(({ id }) => id),
    ["a::1"],
  );
});

test("add-ons, which the Settings and every page with films ask for", async () => {
  const { loadInstalled } = await import("../src/lib/addon-store.ts");
  const one = { id: "a", transportUrl: "https://addon.example/manifest.json", installedAt: 1 };
  keep(`harbor.installed-addons.${ME}`, [null, {}, one]);
  assert.deepEqual(loadInstalled(), [one]);
  for (const none of [5, { x: null }]) {
    keep(`harbor.installed-addons.${ME}`, none);
    assert.deepEqual(loadInstalled(), []);
  }
});

test("where one has stopped in a film", async () => {
  const { readResumeMs, resumeRawEntries, saveResumeMs } = await import("../src/lib/resume.ts");
  saveResumeMs("tt1", 65_000);
  for (const key of Object.keys(localStorage).filter((name) => name.startsWith("harbor.resume")))
    keep(key, { x: null, y: {}, ...JSON.parse(localStorage.getItem(key)!) });
  assert.equal(readResumeMs("tt1"), 65_000);
  assert.deepEqual(Object.keys(resumeRawEntries()), ["tt1"]);
});

test("books one keeps", async () => {
  const { ebookLibrary } = await import("../src/lib/ebook/library.ts");
  keep("harbor.ebook.library.v1", [null, {}, { id: "openlibrary:dune", title: "Dune" }]);
  assert.deepEqual(
    ebookLibrary().map(({ title }) => title),
    ["Dune"],
  );
});

test("what waits to be told to the account is told", async () => {
  const { unsentMarks } = await import("../src/lib/stremio-unsent-marks.ts");
  const film = { cid: "tt1", meta: { id: "tt1", type: "movie", name: "One" }, ids: ["tt1"], at: 5 };
  keep(
    `harbor.manualwatched.unsent.v1.${ME}`,
    beside({ z: { cid: "z" }, tt1: film, tt2: { ...film, cid: "tt2", at: 9 } }),
  );
  assert.deepEqual(
    unsentMarks().map(({ cid }) => cid),
    ["tt2", "tt1"],
  );
});

test("the rows of the last days on Discover", async () => {
  const { selectDailyRows } = await import("../src/lib/feed/daily-rows.ts");
  const { DEFAULT } = await import("../src/lib/settings/defaults.ts");
  const { buildAffinity } = await import("../src/lib/discover/affinity.ts");
  for (const [at, ring] of [[null, {}, { day: 1 }], { x: null }, 5].entries()) {
    keep("harbor.discover.rows.v1", ring);
    const day = new Date(2026, 11, 20 + at);
    assert.ok(selectDailyRows("a-key", buildAffinity([]), DEFAULT, 14, day).length > 4);
  }
});

test("titles in Continue Watching", async () => {
  const { listLocalCw } = await import("../src/lib/local-cw.ts");
  const film = { id: "tt1", type: "movie", name: "One", positionMs: 5, durationMs: 100, t: 5 };
  // Home makes a date of the time at every start. A title without one stays, as the oldest.
  const undated = [undefined, "soon", 9e99].map((t, i) => ({ ...film, id: `tt${i + 2}`, t }));
  keep(
    `harbor.localcw.v1.${ME}`,
    beside({ tt1: film, ...Object.fromEntries(undated.map((one) => [one.id, one])) }),
  );
  keep(`harbor.localcw.private.v1.${ME}`, null);
  assert.deepEqual(listLocalCw(true), []);
  assert.deepEqual(listLocalCw(), [film, ...undated.map((one) => ({ ...one, t: 0 }))]);
});

test("series one has marked as watched", async () => {
  const { manualWatchedLibraryItems } = await import("../src/lib/manual-watched.ts");
  keep(`harbor.manualwatched.v1.${ME}`, ["tt1|1|1"]);
  keep(`harbor.manualwatched.meta.v1.${ME}`, beside({ tt1: { type: "series", name: "One" } }));
  assert.deepEqual(
    manualWatchedLibraryItems().map(({ name }) => name),
    ["One"],
  );
});
