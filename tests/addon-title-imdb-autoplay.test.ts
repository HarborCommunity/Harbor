import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { bestAvailablePreDownloadStream } from "../src/components/player/episode-panel/pre-download-source.ts";
import * as episodeSpan from "../src/lib/episode-span.ts";
import * as history from "../src/lib/playback-history.ts";
import * as standIns from "../src/lib/streams/stand-ins.ts";
import * as titleLookup from "../src/lib/streams/title-imdb-lookup.ts";
import * as trust from "../src/lib/streams/trust.ts";
import * as sourceMatch from "../src/lib/together/source-match.ts";
import { hookHarness } from "./helpers/hook-harness.ts";

type Row = Record<string, unknown> & { url: string };

const row = (url: string, over: Record<string, unknown> = {}): Row => ({
  addonId: "any",
  addonName: "Any",
  url,
  title: "1080p",
  parsedTitle: "",
  resolution: "1080p",
  source: "Other",
  releaseGroupNormalized: null,
  audioLanguages: [],
  season: null,
  episode: null,
  seasonPack: false,
  size: null,
  cached: {},
  inLibrary: {},
  ...over,
});

/** What autoplay likes best: a file that names the show and the episode. */
const exact = { title: "Show S01E03 1080p", parsedTitle: "Show", season: 1, episode: 3 };
const own = row("own");
const guessed = row("guessed", { ...exact, imdbByTitle: true });

const remembered = (over: Record<string, unknown>) => ({ addonId: "any", savedAt: 1, ...over });
const lineage = { sourceEntryLineage: true, sourceEntryBestEffort: true };

/** The addresses that the real automatic choice would start, in its order, after each change. */
function startsAfter(rows: Row[], ...changes: Record<string, unknown>[]): string[][] {
  const hook = hookHarness("src/views/play-picker/use-auto-candidates.ts", "useAutoCandidates", {
    "@/lib/dead-streams": { isStreamDead: (s: Row) => s.dead === true, forgetDeadStreams() {} },
    "@/lib/torrent/stremio-stream": { engineP2pEligible: () => false },
    "@/lib/playback-history": history,
    "@/lib/together/source-match": sourceMatch,
    "@/lib/together/host-stream": { hostSourceStream: () => null },
    "./picker-utils": {
      hasInstantMarker: () => false,
      isWatchHub: () => false,
      needsDownload: () => false,
      streamMatchesLangs: () => true,
    },
    "@/lib/streams/stand-ins": standIns,
    "@/lib/streams/trust": trust,
    "@/lib/episode-span": episodeSpan,
  });
  const props = {
    filteredPicker: { all: rows, allRaw: rows, primary: rows[0] ?? null },
    previousPlayback: null,
    sourceEntry: null,
    isCached: () => true,
    addons: [],
    hasStrongAddon: false,
    isTorrentioStream: () => false,
    preferredLangs: [],
    season: 1,
    episode: 3,
    expectedTitle: "Show",
  };
  const out = changes.map((over) => hook.render({ ...props, ...over }) as Row[]);
  hook.unmount();
  return out.map((list) => list.map((s) => s.url));
}
const starts = (rows: Row[], over: Record<string, unknown> = {}) => startsAfter(rows, over)[0];

test("a title's own stream starts before a better looking one that its looked-up id brought", () => {
  assert.deepEqual(starts([guessed, own]), ["own", "guessed"]);
  const known = { ...guessed, imdbByTitle: undefined };
  assert.deepEqual(starts([known, own]), ["guessed", "own"], "without the mark nothing changes");
});

test("a remembered addon and quality lead to the title's own stream first", () => {
  const sourceEntry = remembered({ resolution: "1080p", source: "Other" });
  assert.deepEqual(starts([guessed, own], { sourceEntry, ...lineage }), ["own", "guessed"]);
  assert.deepEqual(starts([guessed, own], { sourceEntry }), ["own", "guessed"]);
  const small = row("small", { resolution: "720p" });
  assert.deepEqual(starts([guessed, small], { sourceEntry, ...lineage }), ["small", "guessed"]);
  const gone = remembered({ addonId: "gone", resolution: "1080p", bingeGroup: "gone" });
  assert.deepEqual(starts([guessed, small], { sourceEntry: gone }), ["small", "guessed"]);
});

test("a remembered addon still leads where only the looked-up id brought streams", () => {
  const other = { ...guessed, url: "other", addonId: "other" };
  const sourceEntry = remembered({ resolution: "1080p", source: "Other" });
  const order = ["guessed", "other"];
  assert.deepEqual(starts([other, guessed], { sourceEntry, ...lineage }), order);
  const dead = { ...own, dead: true };
  assert.deepEqual(starts([dead, other, guessed], { sourceEntry, ...lineage }), order);
});

test("an own stream that cannot start does not take the lead from a remembered addon", () => {
  const other = { ...guessed, url: "other", addonId: "other" };
  const sourceEntry = remembered({ resolution: "1080p", source: "Other" });
  const order = ["guessed", "other"];
  const torrent = { ...own, url: undefined as never, infoHash: "c".repeat(40) };
  const isCached = (s: Row) => s !== torrent;
  assert.deepEqual(starts([torrent, other, guessed], { sourceEntry, ...lineage, isCached }), order);
  const all = [other, guessed];
  const hidden = { all, allRaw: [{ ...own, addonId: "else" }, ...all], primary: other };
  assert.deepEqual(starts([], { sourceEntry, ...lineage, filteredPicker: hidden }), order);
});

test("a stream found by the name alone does not start by itself", () => {
  const titleUnsure = true;
  assert.deepEqual(starts([guessed], { titleUnsure }), []);
  assert.deepEqual(starts([guessed, own], { titleUnsure }), ["own"]);
  assert.deepEqual(starts([guessed], { titleUnsure, lastResort: true }), []);
  const dead = { ...guessed, dead: true };
  assert.deepEqual(starts([dead], { titleUnsure, lastResort: true }), []);
  assert.deepEqual(starts([dead], { lastResort: true }), ["guessed"]);
  const sourceEntry = remembered({ resolution: "1080p", source: "Other" });
  assert.deepEqual(starts([guessed], { titleUnsure, sourceEntry }), []);
  assert.deepEqual(starts([guessed], { titleUnsure, sourceEntry, ...lineage }), []);
});

test("a title whose year becomes known starts what its name led to", () => {
  const known = startsAfter([guessed], { titleUnsure: true }, { titleUnsure: false });
  assert.deepEqual(known, [[], ["guessed"]]);
});

test("a release that was picked by hand goes on by itself although only the name led to it", () => {
  const titleUnsure = true;
  const previousPlayback = remembered({ url: "guessed" });
  assert.deepEqual(starts([own, guessed], { titleUnsure, previousPlayback }), ["guessed", "own"]);
  const release = { ...guessed, behaviorHints: { bingeGroup: "any|x" } };
  const sourceEntry = remembered({ bingeGroup: "any|x" });
  for (const kept of [{}, lineage]) {
    const next = starts([own, release], { titleUnsure, sourceEntry, ...kept });
    assert.deepEqual(next, ["guessed", "own"]);
  }
  const ownRelease = { ...own, behaviorHints: { bingeGroup: "any|x" } };
  const both = starts([release, ownRelease], { titleUnsure, sourceEntry, ...lineage });
  assert.deepEqual(both, ["own"], "the title's own copy of it comes first");
});

test("a room guest starts the host's own file, however it was found", () => {
  const titleUnsure = true;
  const infoHash = "a".repeat(40);
  const same = { ...guessed, infoHash };
  const host = { hostSource: { infoHash } };
  assert.deepEqual(starts([own, same], { titleUnsure, ...host }), ["guessed", "own"]);
  const other = { hostSource: { infoHash: "b".repeat(40), resolution: "1080p" } };
  assert.deepEqual(starts([same], { titleUnsure, ...other }), []);
  const small = row("small", { resolution: "720p" });
  assert.deepEqual(starts([same, small], other), ["small", "guessed"]);
});

/** Runs the real autoplay over one state of the source search. */
function fired(over: Record<string, unknown>, sinceStart = 5_000, passes = 0) {
  const played: unknown[] = [];
  let settled = false;
  let now = 100_000;
  const hook = hookHarness(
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
      "@/lib/episode-span": episodeSpan,
      "@/lib/playback-history": history,
      "@/lib/together/provider": { useTogether: () => ({ snapshot: { state: "idle" } }) },
      "./auto-position": { autoStart: () => 0, rememberAutoPick() {} },
    },
    { window: { setTimeout: () => 1, clearTimeout() {} }, performance: { now: () => now } },
  );
  const autoFiredRef = { current: false };
  for (let i = 0; i < 3; i++, now += passes) {
    hook.render({
      autoActive: true,
      resolving: null,
      autoAttemptIdx: 0,
      autoSettleReady: settled,
      pipelineDone: false,
      firstResultAt: now - 4_500,
      isCached: () => true,
      p2pAutoConsent: false,
      preferredLangs: [],
      hasStrongAddon: false,
      isTorrentioStream: () => false,
      season: 1,
      episode: 3,
      pipelineStartedAt: now - sinceStart,
      autoFiredRef,
      setAutoSettleReady: (ready: boolean) => (settled = ready),
      setAutoCancelled() {},
      onPlay: (s: Row) => played.push(s.url),
      ...over,
    });
  }
  hook.unmount();
  return played;
}

const progress = (ownPending: boolean) => ({
  settled: 9,
  total: 10,
  queriedAddonIds: ["any"],
  settledAddonIds: [],
  ownPending,
});

test("autoplay gives the title's own id time to answer before it starts another stream", () => {
  const autoCandidates = [guessed];
  assert.deepEqual(fired({ autoCandidates, addonQuorum: progress(true) }), []);
  assert.deepEqual(fired({ autoCandidates, addonQuorum: progress(false) }), ["guessed"]);
  assert.deepEqual(fired({ autoCandidates: [own], addonQuorum: progress(true) }), ["own"]);
  const late = fired({ autoCandidates, addonQuorum: progress(true) }, 10_000);
  assert.deepEqual(late, ["guessed"], "but not for ever");
  const done = { autoCandidates, addonQuorum: progress(true), pipelineDone: true };
  assert.deepEqual(fired(done), ["guessed"]);
});

test("a stream that looks sure at once waits for the title's own id as well", () => {
  const soon = (stream: Row, ownPending: boolean) => {
    const over = { autoCandidates: [stream], addonQuorum: progress(ownPending) };
    return fired({ ...over, firstResultAt: 100_000, pipelineStartedAt: 100_000 }, 0, 400);
  };
  assert.deepEqual(soon(own, true), ["own"]);
  assert.deepEqual(soon(guessed, false), ["guessed"]);
  assert.deepEqual(soon(guessed, true), []);
});

test("autoplay does not wait with the host's source", () => {
  const hostSource = { infoHash: "a".repeat(40) };
  const now = { autoCandidates: [guessed], addonQuorum: progress(true), hostSource };
  assert.deepEqual(fired(now), ["guessed"]);
});

test("autoplay does not wait with a source that was chosen before", () => {
  const chosen = { preferredSourceEntry: remembered({}), preferredSourceMatched: true };
  const now = { autoCandidates: [guessed], addonQuorum: progress(true), ...chosen };
  assert.deepEqual(fired(now), ["guessed"]);
});

test("the automatic download takes a title's own stream first and none found by the name alone", () => {
  const episode = { season: 1, episode: 3 };
  const best = (rows: Row[], unsure: boolean) =>
    bestAvailablePreDownloadStream(standIns.ownStreamsFirst(rows as never, unsure), episode)?.url;
  assert.equal(best([guessed, own], false), "own");
  assert.equal(best([guessed], false), "guessed");
  assert.equal(best([guessed], true), undefined);
  assert.equal(best([guessed, own], true), "own");
});

test("casting swaps a title's own stream for no stream of its looked-up id", async () => {
  const swapped = async (rows: Row[], playing: object = {}, title: object = {}) => {
    const resolve = hookHarness("src/views/player/cast-resolve.ts", "resolveCompatibleCastUrl", {
      "@/lib/streams/stand-ins": standIns,
      "@/lib/streams/selection": { selectionContextForMetaType: () => undefined },
      "@/lib/cast/device-caps": {
        checkStreamCompat: () => ({ ok: false, reasons: [] }),
        getDeviceCaps: () => ({}),
        pickBestCompatStream: (streams: Row[]) => streams[0] ?? null,
        pickTranscodeProfile: () => ({}),
        keepCodecsProfile: () => ({}),
      },
      "@/lib/cast": { isFfmpegPresent: async () => true },
      "@/lib/debrid/registry": {},
      "@/lib/picker-cache": { peekPickerCache: () => ({ result: { picker: { all: rows } } }) },
      "@/lib/stream-proxy": {},
      "@/lib/streams/title-imdb-lookup": titleLookup,
      "@/lib/streams/resolve": {
        resolveStream: async (s: Row) => ({ ok: true, data: { url: s.url } }),
      },
    });
    const known = { id: "mx:1", type: "series", name: "Show", releaseInfo: "2020" };
    const src = { url: "playing", ...playing, meta: { ...known, ...title } };
    return (await resolve.render(src, { kind: "chromecast" }, [], {})).url;
  };
  assert.equal(await swapped([guessed, own]), "own");
  assert.equal(await swapped([guessed]), "guessed");
  const byName = { releaseInfo: undefined };
  assert.equal(await swapped([guessed], {}, byName), "playing", "nobody chose that title");
  assert.equal(await swapped([guessed, own], {}, byName), "own");
  const other = { ...guessed, url: "other" };
  assert.equal(await swapped([other, guessed], { url: guessed.url }, byName), "other");
  const torrent = { ...guessed, url: null, infoHash: "AB" } as unknown as Row;
  const ofTorrent = { streamRef: { infoHash: "ab" } };
  assert.equal(await swapped([other, torrent], ofTorrent, byName), "other", "one was picked");
  assert.equal(await swapped([other, torrent], { streamRef: {} }, byName), "playing");
});
