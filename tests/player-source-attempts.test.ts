import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import * as deadStreams from "../src/lib/dead-streams.ts";
import * as stallWait from "../src/lib/player/stall-wait.ts";
import * as autoPosition from "../src/views/play-picker/auto-position.ts";
import { hookHarness } from "./helpers/hook-harness.ts";

type Source = { url?: string; infoHash?: string; addonId: string; title: string };
type End = "plays" | "list has nothing left" | "player stays on it" | "still trying";

const direct = (n: number): Source => ({
  url: `https://example.test/${n}.mp4`,
  addonId: "a",
  title: `Source ${n}`,
});
const torrent = (n: number): Source => ({ infoHash: `hash${n}`, addonId: "a", title: `T${n}` });
const many = (make: (n: number) => Source, count: number) =>
  Array.from({ length: count }, (_, i) => make(i + 1));

/** The player with one source; next holds the attempt of every list it opened again. */
function openPlayer(options: {
  source?: Source;
  attempt?: number | null;
  inRoom?: boolean;
  isLive?: boolean;
  stall?: boolean;
  autoFired?: boolean;
}) {
  let stalled: (() => void) | undefined;
  const hook = hookHarness(
    "src/views/player/hooks/use-next-source.ts",
    "useNextSource",
    {
      "@/lib/dead-streams": deadStreams,
      "@/lib/player/playback-clock": { getPlaybackPosition: () => 0 },
      "@/lib/player/stall-wait": stallWait,
      "../player-utils": { MAX_AUTORETRY_ATTEMPTS: 5 },
    },
    { window: { setTimeout: (fn: () => void) => ((stalled = fn), 1), clearTimeout() {} } },
  );
  const next: number[] = [];
  const { url = "https://debrid.test/1", ...streamRef } = options.source ?? direct(1);
  const src = {
    // Some sources play through Harbor's own address; the list only knows theirs.
    url: "http://127.0.0.1:1/play",
    historyUrl: url,
    meta: { id: "tt1" },
    attempt: options.attempt,
    autoFired: options.autoFired ?? true,
    isLive: options.isLive ?? false,
    streamRef,
  };
  const snapRef = { current: { status: "loading", videoWidth: 0, videoHeight: 0 } };
  const show = (change: Partial<typeof snapRef.current> = {}) => {
    snapRef.current = { ...snapRef.current, ...change };
    hook.render({
      src,
      snap: snapRef.current,
      snapRef,
      inRoom: options.inRoom ?? false,
      nextOnStall: options.stall ?? false,
      stallWaitSec: 10,
      exitPlayback() {},
      openPicker: (_meta: unknown, _episode: unknown, o: { attempt: number }) =>
        next.push(o.attempt),
    });
  };
  show();
  return { next, show, wait: () => stalled?.() };
}

/** One title from the click on Play until it plays or Harbor gives up; the picker and the player take turns as in the app. */
function run(
  sources: Source[],
  options: {
    works?: number;
    inRoom?: boolean;
    isLive?: boolean;
    how?: "error" | "stall";
    unresolved?: number[];
    startAttempt?: number;
    remembered?: boolean;
    listDone?: (attempt: number) => boolean;
  } = {},
): { tried: number[]; end: End } {
  const { works, inRoom = false, isLive = false, how = "error", unresolved = [] } = options;
  const tried: number[] = [];
  let attempt: number | null = options.startAttempt ?? 0;
  for (let round = 0; round < 30; round++) {
    // The picker opens, with the sources that are not marked dead.
    const listed = sources.filter((s) => !deadStreams.isStreamDead(s));
    const listDone = options.listDone?.(attempt ?? 0) ?? true;
    if (listed.length === 0 && listDone) return { tried, end: "list has nothing left" };
    const picker = hookHarness(
      "src/views/play-picker/use-auto-fire.ts",
      "useAutoFire",
      {
        "@/lib/torrent/stremio-stream": { engineP2pEligible: () => false },
        "./picker-utils": {
          hasInstantMarker: () => true,
          streamMatchesLangs: () => true,
          torrentFilename: () => "",
        },
        "@/lib/streams/episode-file": { episodeVariantMatch: () => true },
        "@/lib/episode-span": { episodeSpanContains: () => true },
        "@/lib/playback-history": { preferredSourceAddonPending: () => false },
        "@/lib/together/provider": {
          useTogether: () => ({ snapshot: { state: inRoom ? "joined" : "idle" } }),
        },
        "./auto-position": autoPosition,
      },
      { window: { setTimeout: () => 1, clearTimeout() {} } },
    );
    let picked: Source | null | undefined;
    const autoFiredRef = { current: false };
    let autoAttemptIdx = 0;
    const show = () => {
      picked = undefined;
      picker.render({
        autoActive: true,
        rememberedHandledFirst: options.remembered === true && attempt === 0,
        preferredSourceMatched: options.remembered === true,
        attempt,
        autoCandidates: listed,
        resolving: null,
        autoAttemptIdx,
        autoSettleReady: true,
        pipelineDone: listDone,
        firstResultAt: 0,
        isCached: () => true,
        p2pAutoConsent: false,
        preferredLangs: [],
        hasStrongAddon: false,
        isTorrentioStream: () => false,
        addonQuorum: { settled: 1, total: 1, queriedAddonIds: [], settledAddonIds: [] },
        pipelineStartedAt: 0,
        autoFiredRef,
        setAutoSettleReady() {},
        setAutoCancelled() {},
        onPlay: (s: Source | null) => (picked = s),
      });
    };
    show();
    // The picker itself opens the source that played last time.
    if (options.remembered && attempt === 0) picked = listed[0];
    // A source whose link cannot be made never reaches the player; the picker takes the next one itself.
    while (picked && unresolved.includes(sources.indexOf(picked) + 1)) {
      if (++autoAttemptIdx >= listed.length) return { tried, end: "list has nothing left" };
      autoFiredRef.current = false;
      show();
    }
    if (picked === null) return { tried, end: "list has nothing left" };
    if (picked === undefined) return { tried, end: "still trying" };
    const n = sources.indexOf(picked) + 1;
    tried.push(n);
    if (n === works) return { tried, end: "plays" };

    const player = openPlayer({ source: picked, attempt, inRoom, isLive, stall: how === "stall" });
    if (how === "stall") player.wait();
    else player.show({ status: "error" });
    const next = player.next[0];
    if (next == null) return { tried, end: "player stays on it" };
    attempt = next;
  }
  return { tried, end: "still trying" };
}

test.beforeEach(() => deadStreams.clearDeadStreams());

for (const [kind, make] of [
  ["direct links", direct],
  ["torrents", torrent],
] as const) {
  test(`${kind}: with every source dead each is tried once, then it ends`, () => {
    assert.deepEqual(run(many(make, 3)), { tried: [1, 2, 3], end: "list has nothing left" });
  });

  test(`${kind}: the fifth of six is reached`, () => {
    assert.deepEqual(run(many(make, 6), { works: 5 }), { tried: [1, 2, 3, 4, 5], end: "plays" });
  });

  test(`${kind}: one dead source is tried once`, () => {
    assert.deepEqual(run(many(make, 1)), { tried: [1], end: "list has nothing left" });
  });

  test(`${kind}: a long list of dead sources stops at the limit`, () => {
    const { tried, end } = run(many(make, 20));
    assert.deepEqual(tried, [1, 2, 3, 4, 5, 6]);
    assert.equal(end, "player stays on it");
  });

  test(`${kind}: after a dead remembered source the others follow in order`, () => {
    assert.deepEqual(run(many(make, 3), { remembered: true }).tried, [1, 2, 3]);
  });

  test(`${kind}: a stalled source goes on in the same way`, () => {
    const how = "stall";
    assert.deepEqual(run(many(make, 3), { how }).tried, [1, 2, 3]);
    deadStreams.clearDeadStreams();
    assert.deepEqual(run(many(make, 20), { how }).tried, [1, 2, 3, 4, 5, 6]);
    deadStreams.clearDeadStreams();
    assert.equal(run(many(make, 6), { works: 5, how }).end, "plays");
  });

  test(`${kind}: one that failed is not picked by itself the next time`, () => {
    run(many(make, 2), { works: 2 });
    assert.deepEqual(run(many(make, 2), { works: 2 }).tried, [2]);
  });
}

test("direct links and torrents in one list are each tried once", () => {
  const mixed = [direct(1), torrent(2), torrent(3), direct(4), direct(5)];
  assert.deepEqual(run(mixed).tried, [1, 2, 3, 4, 5]);
});

test("a source whose link could not be made does not send autoplay back", () => {
  assert.deepEqual(run(many(direct, 5), { unresolved: [1, 2] }).tried, [3, 4, 5]);
});

test("a list that is still filling is waited for, not started over", () => {
  const listDone = (attempt: number) => attempt === 0;
  assert.deepEqual(run(many(direct, 1), { listDone }), { tried: [1], end: "still trying" });
});

test("a failed download still leads to the one source in the list", () => {
  // The picker opens with attempt 0 and plays the file on the disk; that pick is never told.
  run([direct(8), direct(9)], { works: 1 });
  autoPosition.autoStart(0);
  assert.deepEqual(run(many(direct, 1), { startAttempt: 1, works: 1 }).end, "plays");
});

test("in a room and on live TV the player leaves a failed source alone", () => {
  for (const how of ["error", "stall"] as const) {
    assert.deepEqual(run(many(direct, 3), { inRoom: true, how }).tried, [1]);
    assert.deepEqual(run(many(direct, 3), { isLive: true, how }).tried, [1]);
  }
});

test("a room takes its last source again, as it did", () => {
  autoPosition.autoStart(0);
  autoPosition.rememberAutoPick(1, direct(2) as never);
  assert.equal(run(many(direct, 2), { inRoom: true, startAttempt: 1, works: 2 }).end, "plays");
});

test("a source that already played is not replaced", () => {
  const player = openPlayer({ stall: true });
  player.show({ status: "playing", videoWidth: 1920, videoHeight: 1080 });
  player.show({ status: "error", videoWidth: 0, videoHeight: 0 });
  player.wait();
  assert.deepEqual(player.next, []);
});

test("a source somebody picked by hand is not replaced", () => {
  const player = openPlayer({ autoFired: false, stall: true });
  player.show({ status: "error" });
  player.wait();
  assert.deepEqual(player.next, []);
});

test("a failure and the end of the waiting time open the list once", () => {
  const player = openPlayer({ stall: true });
  player.show({ status: "error" });
  player.wait();
  assert.deepEqual(player.next, [1]);
});
