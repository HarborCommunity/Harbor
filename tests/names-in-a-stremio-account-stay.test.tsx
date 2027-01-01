import assert from "node:assert/strict";
import test from "node:test";
import { settle } from "./helpers/window-keys.tsx";
import { openHarbor } from "./helpers/harbor-page.tsx";
import { wholePage } from "./helpers/whole-page.tsx";
import { stremioLibrary } from "./helpers/stremio-library.ts";

// Harbor once saved wrong names, and repaired them at the first Home of every account: whatever somebody had
// begun got the English name and the picture of Cinemeta, in Stremio's own library and on every device.
const { Home } = await import("@/views/home");

const NAMES = {
  tt0120737: "Der Herr der Ringe: Die Gefährten",
  tt0245429: "千と千尋の神隠し",
};
const ENGLISH = {
  tt0120737: "The Lord of the Rings: The Fellowship of the Ring",
  tt0245429: "Spirited Away",
};

test("a title keeps the name it has in somebody's Stremio account", async (t) => {
  let library!: ReturnType<typeof stremioLibrary>;
  const view = await openHarbor(wholePage(<Home active />), () => {
    const held = Object.entries(NAMES).map(([_id, name]) => ({
      _id,
      name,
      type: "movie",
      poster: `https://pictures.example/${_id}.jpg`,
      removed: false,
      temp: false,
      _ctime: "2026-12-01T20:00:00.000Z",
      _mtime: "2026-12-20T20:00:00.000Z",
      state: { timeOffset: 600_000, duration: 6_000_000, lastWatched: "2026-12-20T20:00:00.000Z" },
    }));
    library = stremioLibrary(...held);
    const others = globalThis.fetch;
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const [, id] = /\/meta\/movie\/(tt\d+)\.json/.exec(String(input)) ?? [];
      if (!id) return others(input, init);
      const meta = { id, type: "movie", name: ENGLISH[id as never], poster: "https://c.example/" };
      return Response.json({ meta });
    }) as typeof fetch;
  });
  t.after(view.unmount);
  await settle(1_500);
  assert.deepEqual([...new Set(library.asked)], Object.keys(NAMES), "Home has read the account");
  const names = [...library.items.values()].map(({ _id, name }) => [_id, name]);
  assert.deepEqual(Object.fromEntries(names), NAMES);
  assert.equal(library.writes, 0);
});

const HERE = { name: ENGLISH.tt0120737, poster: "https://c.example/english.jpg" };
const THERE = { name: NAMES.tt0120737, poster: "https://pictures.example/german.jpg" };
const kept = (state = {}) => ({
  ...THERE,
  _id: "tt0120737",
  type: "movie",
  background: "https://pictures.example/wide.jpg",
  removed: false,
  temp: false,
  _ctime: "2026-12-01T20:00:00.000Z",
  _mtime: "2026-12-20T20:00:00.000Z",
  state: { timeOffset: 0, duration: 0, ...state },
});
const looksOf = (library: ReturnType<typeof stremioLibrary>) => {
  const { name, poster, background } = library.items.get("tt0120737")!;
  return { name, poster, background };
};

test("nor does playing it change that", async () => {
  const { flushTitle, notePlay } = await import("@/lib/stremio-write-queue");
  const library = stremioLibrary(kept());
  const film = { id: "tt0120737", ...HERE, videoId: "tt0120737", at: "2026-12-28T20:00:00.000Z" };
  const so = { isSeries: false, isEpisode: false, failed: false };
  const end = { isOver: false, isFinale: false, positionMs: 900_000, durationMs: 6_000_000 };
  notePlay("made-up", { ...film, ...so, ...end });
  await flushTitle("made-up", "tt0120737", true);
  assert.equal(library.items.get("tt0120737")!.state.timeOffset, 900_000);
  assert.deepEqual([looksOf(library).name, looksOf(library).poster], Object.values(THERE));
});

test("nor does marking it as watched", async () => {
  const { markMovieWatchedStremio } = await import("@/lib/stremio-watched-sync");
  const library = stremioLibrary(kept());
  const meta = { id: "tt0120737", type: "movie", ...HERE, background: "https://c.example/w.jpg" };
  assert.ok(await markMovieWatchedStremio("made-up", meta as never, "tt0120737", true));
  assert.equal(library.items.get("tt0120737")!.state.flaggedWatched, 1);
  const { background, name, poster } = kept();
  assert.deepEqual(looksOf(library), { name, poster, background });
});
