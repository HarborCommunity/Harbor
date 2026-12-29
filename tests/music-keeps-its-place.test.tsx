import { act } from "./helpers/picker-dom.tsx";
import { wholeHarbor } from "./helpers/whole-harbor.tsx";
import { later, settle } from "./helpers/window-keys.tsx";
import "./_indexeddb-stub.ts";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { emit } from "@tauri-apps/api/event";

// Yesterday somebody stopped two minutes into a song. Today its source is away for a moment: there is no
// internet yet, nobody is signed in, or the disk is not plugged in.
const {
  getMusicState,
  initializeMusic,
  nextMusic,
  playMusic,
  previousMusic,
  seekMusic,
  toggleMusicPlayback,
} = await import("@/lib/music/player");

const SONG = {
  ...{ id: "one", connectorId: "server", title: "Weird Fishes", artist: "A band", album: "" },
  ...{ artwork: "", durationSeconds: 318, durationLabel: "5:18" },
};
const OTHER = { ...SONG, id: "two", title: "Teardrop" };
/** Of this one another copy is always found, and it is away like the first. */
const THIRD = { ...SONG, id: "three", title: "Roads" };
const onDisk = (song: typeof SONG) => ({ ...song, id: `${song.id}-disk`, connectorId: "local" });
const KEY = "harbor.music.session.v1";
type Played = { track: typeof SONG };

const bar = () => document.querySelector("[data-music-dock]");
const kept = () => JSON.parse(localStorage.getItem(KEY)!);

/** Harbor on the next day. `heard` is all that its engine was asked for. */
async function nextDay(t: TestContext) {
  const heard: string[] = [];
  const tried: string[] = [];
  const source = { isAway: false };
  const known: Record<string, (asked?: any) => unknown> = {
    mpv_probe: () => ({ available: true }),
    music_db_init: () => ({ likedIds: [], likedTracks: [], recents: [], queue: [SONG, OTHER] }),
    music_connections: () => [
      { id: "server", name: "", kind: "server", status: "connected", capabilities: ["play"] },
      { id: "local", name: "", kind: "local", status: "connected", capabilities: ["play"] },
    ],
    music_source_candidates: ({ track }: Played) => {
      if (source.isAway && track.title !== THIRD.title) return [];
      const copy = { ...track, id: "three-copy" };
      return (track.title === THIRD.title ? [track, copy] : [track]).map((found) => ({
        ...{ connectorId: "server", connectorName: "", health: "healthy", track: found },
      }));
    },
    music_play_track: ({ track }: Played) => {
      tried.push(track.id);
      if (source.isAway) throw new Error("nobody is there");
      heard.push(`plays ${track.title}`);
    },
    music_engine_seek: ({ position }) => void heard.push(`goes to ${position}`),
  };
  const desktop = new Proxy(known, {
    get: (all, name: string) => all[name] ?? (/^music_/.test(name) ? () => [] : undefined),
  });
  const yesterday = { sourceKey: "server:one", position: 120, savedAt: Date.now() - 864e5 };
  const before = () => localStorage.setItem(KEY, JSON.stringify({ ...yesterday, track: SONG }));
  await wholeHarbor(t, desktop, {}, { before });
  await act(async () => void (await initializeMusic()));
  await settle(3_000);
  return { heard, tried, source };
}
async function press() {
  await act(() => toggleMusicPlayback());
  await settle(1_000);
}
const engine = (event: object) => act(() => emit("music://event", event));
/** A song plays up to `seconds`, and then its source goes away. */
async function breaksOff(source: { isAway: boolean }, seconds: number, song = SONG) {
  source.isAway = false;
  await act(() => playMusic(song as never, [SONG, OTHER, THIRD] as never));
  await engine({ event: "file-loaded" });
  await engine({ event: "property-change", name: "time-pos", data: seconds });
  source.isAway = true;
  await engine({ event: "end-file", reason: "error" });
  await settle(1_000);
  assert.equal(getMusicState().phase, "error");
}
async function internet(isThere: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: isThere });
  await act(() => void window.dispatchEvent(new Event(isThere ? "online" : "offline")));
}
await internet(true);

const now = () => {
  const { current, currentTime } = getMusicState();
  return [current?.title, currentTime];
};

test("music while its source is away", async (t) => {
  const { heard, tried, source } = await nextDay(t);
  // The player hears the engine once per program, so all of this happens in one.
  t.beforeEach(async () => {
    source.isAway = false;
    heard.length = 0;
    await internet(true);
  });

  await t.test(
    "a press while the source is away loses neither the place nor the song",
    async () => {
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
      await engine({ event: "file-loaded" });
      await settle(500);
      assert.deepEqual(heard, ["plays Weird Fishes", "goes to 120"]);

      // With internet a song that nothing can play is still passed over.
      source.isAway = true;
      await act(() => playMusic(SONG as never, [SONG, OTHER] as never).catch(() => {}));
      await later(30);
      assert.equal(getMusicState().current?.title, "Teardrop");
    },
  );

  await t.test("Retry keeps the place too", async () => {
    await internet(false);
    await breaksOff(source, 100);
    const again = [...bar()!.querySelectorAll("button")].find((b) => b.textContent === "Retry");
    await act(() => again!.click());
    await settle(1_000);
    assert.deepEqual(now(), ["Weird Fishes", 100]);
  });

  await t.test(
    "the place is kept when another copy of the song is found that does not play either",
    async () => {
      await internet(false);
      await breaksOff(source, 100, THIRD);
      await act(() => seekMusic(100));
      tried.length = 0;
      await press();
      assert.ok(tried.includes("three-copy"));
      assert.equal(getMusicState().phase, "error");
      assert.deepEqual(now(), ["Roads", 100]);
    },
  );

  await t.test(
    "Previous goes to the beginning, and then to the song before, also when nothing plays",
    async () => {
      await internet(false);
      await breaksOff(source, 100, OTHER);
      await act(() => previousMusic());
      assert.deepEqual(now(), ["Teardrop", 0]);
      await act(() => previousMusic());
      await settle(1_000);
      assert.equal(getMusicState().current?.title, "Weird Fishes");
      source.isAway = false;
      heard.length = 0;
      await press();
      await engine({ event: "file-loaded" });
      assert.deepEqual(heard, ["plays Weird Fishes"], "from its beginning");
    },
  );

  await t.test("a place that waits belongs to its song alone", async () => {
    await internet(false);
    await breaksOff(source, 100);
    await press();
    source.isAway = false;
    await act(() => nextMusic());
    await engine({ event: "file-loaded" });
    heard.length = 0;
    await act(() => playMusic(SONG as never, getMusicState().queue, new Set(), true));
    await engine({ event: "file-loaded" });
    assert.deepEqual(heard, ["plays Weird Fishes"]);
  });

  await t.test(
    "a song that ends without internet does not take the rest of the queue with it",
    async () => {
      await breaksOff(source, 100);
      source.isAway = false;
      await press();
      await engine({ event: "file-loaded" });
      await internet(false);
      source.isAway = true;
      await later(5);
      await engine({ event: "end-file", reason: "eof" });
      await settle(3_000);
      assert.deepEqual([getMusicState().phase, ...now()], ["error", "Teardrop", 0]);
    },
  );

  await t.test(
    "a file on the disk that is gone is passed over, also without internet",
    async () => {
      await internet(false);
      source.isAway = true;
      const queue = [SONG, OTHER].map(onDisk);
      await act(() => playMusic(queue[0] as never, queue as never).catch(() => {}));
      await later(30);
      assert.equal(getMusicState().current?.title, "Teardrop");
    },
  );

  await t.test("the time bar moves the place of a song that does not play yet", async () => {
    await internet(false);
    await breaksOff(source, 100);
    await act(() => seekMusic(200));
    assert.deepEqual(now(), ["Weird Fishes", 200]);
    source.isAway = false;
    heard.length = 0;
    await press();
    await engine({ event: "file-loaded" });
    await act(() => seekMusic(30));
    assert.deepEqual(heard, ["plays Weird Fishes", "goes to 200", "goes to 30"]);
  });
});
