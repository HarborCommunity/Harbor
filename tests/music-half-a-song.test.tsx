import { act } from "./helpers/picker-dom.tsx";
import { wholeHarbor } from "./helpers/whole-harbor.tsx";
import { settle } from "./helpers/window-keys.tsx";
import "./_indexeddb-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { type MusicCheckpoint, wholeCheckpoint } from "../src/lib/music/session-checkpoint.ts";

const { initializeMusic } = await import("@/lib/music/player");
const KEY = "harbor.music.session.v1";
const SONG = { id: "one", title: "Weird Fishes", artist: "A band", durationSeconds: 318 };

test("Harbor starts with a last song that was kept without its artist", async (t) => {
  const { artist: _, ...half } = SONG;
  const known: Record<string, () => unknown> = {
    mpv_probe: () => ({ available: true }),
    music_db_init: () => ({ likedIds: [], likedTracks: [], recents: [], queue: [] }),
  };
  const desktop = new Proxy(known, {
    get: (all, name: string) => all[name] ?? (/^music_/.test(name) ? () => [] : undefined),
  });
  const kept = JSON.stringify({ track: half, position: 120, savedAt: 1 });
  await wholeHarbor(t, desktop, {}, { before: () => localStorage.setItem(KEY, kept) });
  await act(async () => void (await initializeMusic()));
  await settle(3_000);
  assert.ok(document.querySelector("main"), "Home is there");
  assert.match(document.querySelector("[data-music-dock]")!.textContent!, /Weird Fishes/);
});

test("nothing comes back of a song that the dock could fall over", () => {
  const kept = (track: unknown) =>
    wholeCheckpoint({ track, position: 120, savedAt: 1 } as MusicCheckpoint);
  assert.deepEqual(kept(SONG), { track: SONG, position: 120, savedAt: 1 });
  for (const odd of [null, 5, "one", [], {}, { id: "one" }, { title: "One" }, { ...SONG, id: 1 }])
    assert.equal(kept(odd)!.track, undefined, JSON.stringify(odd));
  const bare = kept({ id: "one", title: "Weird Fishes", artist: null })!.track!;
  assert.deepEqual([bare.artist, bare.durationSeconds], ["", 0]);
  for (const odd of [null, 5, "one", [], true]) assert.equal(wholeCheckpoint(odd as never), null);
});

test("a playlist that is only half there does not come back either", () => {
  const list = { kind: "playlist", id: "p", name: "Evening" } as const;
  const whole = { origin: list, playlistSeeds: [SONG], position: 120, savedAt: 1 };
  assert.equal(wholeCheckpoint(whole as never), whole);
  const rest = { position: 120, savedAt: 1 };
  const halves = [
    { ...rest, playlistSeeds: [null] },
    { ...rest, playlistSeeds: "one" },
    { ...rest, origin: { kind: "catalog", id: "p", name: "Evening" }, playlistSeeds: [SONG] },
    { ...rest, playlistRecommendations: { profile: "a", tracks: [SONG, { id: "two" }] } },
  ];
  for (const half of halves) assert.deepEqual(wholeCheckpoint(half as never), rest);
});
