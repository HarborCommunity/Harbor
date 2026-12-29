import { act } from "./helpers/picker-dom.tsx";
import { wholeHarbor } from "./helpers/whole-harbor.tsx";
import { later, settle } from "./helpers/window-keys.tsx";
import "./_indexeddb-stub.ts";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { emit } from "@tauri-apps/api/event";

// Yesterday somebody stopped two minutes into a song. Today its source is away for a moment: there is no
// internet yet, nobody is signed in, or the disk is not plugged in.
const { getMusicState, initializeMusic, playMusic, toggleMusicPlayback } =
  await import("@/lib/music/player");

const SONG = {
  ...{ id: "one", connectorId: "local", title: "Weird Fishes", artist: "A band", album: "" },
  ...{ artwork: "", durationSeconds: 318, durationLabel: "5:18" },
};
const OTHER = { ...SONG, id: "two", title: "Teardrop" };
const KEY = "harbor.music.session.v1";
type Played = { track: typeof SONG };

const bar = () => document.querySelector("[data-music-dock]");
const kept = () => JSON.parse(localStorage.getItem(KEY)!);

/** Harbor on the next day. `heard` is all that its engine was asked for. */
async function nextDay(t: TestContext) {
  const heard: string[] = [];
  const source = { isAway: false };
  const known: Record<string, (asked?: any) => unknown> = {
    mpv_probe: () => ({ available: true }),
    music_db_init: () => ({ likedIds: [], likedTracks: [], recents: [], queue: [SONG, OTHER] }),
    music_connections: () => [
      { id: "local", name: "", kind: "local", status: "connected", capabilities: ["play"] },
    ],
    music_source_candidates: ({ track }: Played) =>
      source.isAway ? [] : [{ connectorId: "local", connectorName: "", health: "healthy", track }],
    music_play_track: ({ track }: Played) => {
      if (source.isAway) throw new Error("nobody is there");
      heard.push(`plays ${track.title}`);
    },
    music_engine_seek: ({ position }) => void heard.push(`goes to ${position}`),
  };
  const desktop = new Proxy(known, {
    get: (all, name: string) => all[name] ?? (/^music_/.test(name) ? () => [] : undefined),
  });
  const yesterday = { sourceKey: "local:one", position: 120, savedAt: Date.now() - 864e5 };
  const before = () => localStorage.setItem(KEY, JSON.stringify({ ...yesterday, track: SONG }));
  await wholeHarbor(t, desktop, {}, { before });
  await act(async () => void (await initializeMusic()));
  await settle(3_000);
  return { heard, source };
}
async function press() {
  await act(() => toggleMusicPlayback());
  await settle(1_000);
}
async function internet(isThere: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: isThere });
  await act(() => void window.dispatchEvent(new Event(isThere ? "online" : "offline")));
}
await internet(true);

test("a press while the source is away loses neither the place nor the song", async (t) => {
  const { heard, source } = await nextDay(t);
  assert.match(bar()!.textContent!, /Weird Fishes/);
  await internet(false);
  source.isAway = true;
  await press();
  assert.equal(getMusicState().phase, "error");
  // Without internet no other song is tried, and none by itself when it comes back.
  await later(60);
  await internet(true);
  await later(60);
  assert.equal(getMusicState().current?.title, "Weird Fishes");
  assert.deepEqual([kept().track.title, kept().position], ["Weird Fishes", 120]);

  source.isAway = false;
  await press();
  await act(() => emit("music://event", { event: "file-loaded" }));
  await settle(500);
  assert.deepEqual(heard, ["plays Weird Fishes", "goes to 120"]);

  // With internet a song that nothing can play is still passed over.
  source.isAway = true;
  await act(() => playMusic(SONG as never, [SONG, OTHER] as never).catch(() => {}));
  await later(30);
  assert.equal(getMusicState().current?.title, "Teardrop");
});
