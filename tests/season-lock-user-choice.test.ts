import assert from "node:assert/strict";
import test from "node:test";
import { emptySnapshot } from "../src/lib/player/bridge.ts";
import * as history from "../src/lib/playback-history.ts";
import * as episodeSpan from "../src/lib/episode-span.ts";
import * as seasonLock from "../src/lib/season-lock.ts";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";

const { keepSeasonLockOnAutomaticPlay, readSeasonLock, saveChosenSeasonSource, saveSeasonLock } =
  seasonLock;

const values = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  },
});

const TORRENTIO = "com.stremio.torrentio.addon";
const SERIES = { id: "tt5839732", type: "series", name: "Orange" };

// Three rows of one episode as a debrid-configured Torrentio lists them: a link, no hash, and a
// bingeGroup that names the season torrent. The two Sav1or rows are different torrents that carry
// the same file name and parse to the same release group.
function row(torrent: string, group: string, episode: number, rank: number, addonId = TORRENTIO) {
  return {
    addonId,
    addonName: "Torrentio TB",
    name: "[TB+] Torrentio\n1080p",
    title: `Orange - S01E0${episode} [1080p] ${group}`,
    url: `https://addon.test/play/${torrent}/${episode}`,
    behaviorHints: { bingeGroup: `torrentio|${torrent}` },
    parsedTitle: "Orange",
    resolution: "1080p",
    source: "Other",
    releaseGroupNormalized: group,
    audioLanguages: [] as string[],
    season: 1,
    episode,
    seasonPack: false,
    size: 1000 + rank,
    cached: {},
    inLibrary: {},
  };
}
const CRUCIBLE = "4276b96b1c4d7893e1d4669e3fa5bf46fff19c9d";
const SAV1OR = "9c0ac9ab750b7f488e1418b71a89e8da4ef1c93e";
const SAV1OR_TWIN = "0a81f0f6a1172b4f530bfa3b153262478b8f6968";
/** Harbor's own order for the episode: CRUCiBLE first, the Sav1or the user wants last. */
const episodeRows = (episode: number) => [
  row(CRUCIBLE, "CRUCIBLE", episode, 0),
  row(SAV1OR_TWIN, "AUDIO", episode, 1),
  row(SAV1OR, "AUDIO", episode, 2),
];
const torrentOf = (stream: { behaviorHints?: { bingeGroup?: string } } | undefined) =>
  stream?.behaviorHints?.bingeGroup?.split("|")[1];

/** The entry the picker, the in-player switch and the episode panel all store for a stream. */
const entryOf = (stream: ReturnType<typeof row>) => ({
  infoHash: null,
  fileIdx: null,
  addonId: stream.addonId,
  url: stream.url,
  title: SERIES.name,
  parsedTitle: stream.parsedTitle,
  resolution: stream.resolution,
  releaseGroup: stream.releaseGroupNormalized,
  source: stream.source,
  audioLanguages: stream.audioLanguages,
  size: stream.size,
  bingeGroup: stream.behaviorHints.bingeGroup,
  cachedSlugs: [],
});

/** The first stream the picker starts by itself for an episode, with the season lock on. */
function firstAutomaticStart(episode: number) {
  const all = episodeRows(episode);
  const hook = hookHarness("src/views/play-picker/use-auto-candidates.ts", "useAutoCandidates", {
    "@/lib/dead-streams": { isStreamDead: () => false },
    "@/lib/torrent/stremio-stream": { engineP2pEligible: () => false },
    "@/lib/playback-history": history,
    "@/lib/together/source-match": { buildMatchScores: () => new Map() },
    "@/lib/together/host-stream": { hostSourceStream: () => null },
    "./picker-utils": {
      hasInstantMarker: () => false,
      isWatchHub: () => false,
      needsDownload: () => false,
      streamMatchesLangs: () => true,
    },
    "@/lib/streams/trust": { titleTokensPresent: () => true },
    "@/lib/episode-span": episodeSpan,
  });
  // As play-picker.tsx hands them over while a lock entry exists.
  const lock = readSeasonLock(SERIES.id, 1);
  const out = hook.render({
    filteredPicker: { all, allRaw: all, primary: all[0] },
    previousPlayback: history.readPlayback(SERIES.id, 1, episode),
    sourceEntry: lock ?? history.readLastSeriesPlayback(SERIES.id),
    sourceEntryLineage: lock == null,
    sourceEntryBestEffort: lock == null,
    isCached: () => true,
    addons: [],
    hasStrongAddon: false,
    isTorrentioStream: () => true,
    preferredLangs: [],
    preferPacks: true,
    sourceEntryFirst: lock != null,
    season: 1,
    episode,
    expectedTitle: SERIES.name,
  });
  hook.unmount();
  return out[0];
}

function switcherHarness(resolveOk = true, loadOk = true) {
  const bridge = {
    load: async () => {
      if (!loadOk) throw new Error("load failed");
    },
    play: async () => {},
  };
  const harness = hookHarness(
    "src/views/player/hooks/use-stream-switcher.ts",
    "useStreamSwitcher",
    {
      "@/lib/player/playback-clock": {
        getPlaybackPosition: () => 0,
        usePlaybackFlag: () => false,
      },
      "@/lib/player/live-src": { isLivePlaybackSrc: () => false },
      "@/lib/picker-cache": { pinPickerCache() {}, unpinPickerCache() {} },
      "@/lib/resume": { readResumeMs: () => 0 },
      "@/lib/dead-streams": { SHORT_PLAYBACK_SEC: 180 },
      "@/lib/playback-history": { savePlayback: history.savePlayback },
      "@/lib/streams/resolve": {
        resolveStream: async (stream: { url: string }) =>
          resolveOk
            ? { ok: true, via: "direct", data: { url: stream.url } }
            : { ok: false, code: "no-source" },
      },
      "@/lib/stream-proxy": {
        registerStreamProxy: async () => ({ url: "", sessionId: "" }),
        unregisterStreamProxy: async () => {},
      },
      "@/lib/player/startup-profile": { playbackStartupProfile: () => undefined },
      "@/lib/streams/playback-redirect": {
        resolvePlaybackRedirect: async ({ url }: { url: string }) => url,
      },
    },
    { window: { setTimeout: () => 0, clearTimeout() {} }, console: { warn() {} } },
  );
  const params = (
    meta: { id: string; type: string; name: string },
    episode: { season: number; episode: number } | undefined,
    onSourceChosen: typeof saveChosenSeasonSource | undefined,
  ) => ({
    bridgeRef: { current: bridge },
    src: { url: "https://media.test/playing.mkv", meta, episode, subtitles: [] },
    snap: { ...emptySnapshot, status: "playing" },
    debrids: [],
    onSourceChosen,
  });
  return { harness, params };
}

test("a chosen source of a series is kept for the episode's season only", () => {
  values.clear();
  const [, , sav1or] = episodeRows(6);
  saveChosenSeasonSource(SERIES, { season: 1 }, entryOf(sav1or));
  assert.equal(readSeasonLock(SERIES.id, 1)?.bingeGroup, `torrentio|${SAV1OR}`);
  assert.equal(readSeasonLock(SERIES.id, 2), null);
});

test("a chosen source of an anime entry is kept for the whole entry", () => {
  values.clear();
  const [, , sav1or] = episodeRows(6);
  saveChosenSeasonSource({ id: "kitsu:11937", type: "anime" }, { season: 1 }, entryOf(sav1or));
  const kept = readSeasonLock("kitsu:11937", null);
  assert.equal(kept?.bingeGroup, `torrentio|${SAV1OR}`);
  assert.equal(kept?.seriesWide, true);
  // Read the way the picker reads an anime entry: without a season.
  assert.equal(readSeasonLock("kitsu:11937", 3)?.bingeGroup, `torrentio|${SAV1OR}`);
});

test("a chosen source of a movie or of a title without an episode is not kept", () => {
  values.clear();
  const [, , sav1or] = episodeRows(6);
  saveChosenSeasonSource({ id: "tt100", type: "movie" }, undefined, entryOf(sav1or));
  saveChosenSeasonSource({ id: "tt100", type: "movie" }, { season: 1 }, entryOf(sav1or));
  saveChosenSeasonSource(SERIES, undefined, entryOf(sav1or));
  assert.equal(values.has("harbor.season-lock.v1"), false);
});

const EP7 = { season: 1, episode: 7 };
const EP8 = { season: 1, episode: 8 };
const EP9 = { season: 1, episode: 9 };

test("an automatic start of another stream leaves the kept source alone once", () => {
  values.clear();
  const [crucible, twin, sav1or] = episodeRows(7);
  saveSeasonLock(SERIES.id, entryOf(sav1or), 1);
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, EP7, twin), true);
  // A second fallback on the same episode is the same lost start.
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, EP7, crucible), true);
  assert.equal(readSeasonLock(SERIES.id, 1)?.bingeGroup, `torrentio|${SAV1OR}`);
});

test("an automatic start may take over when nothing is kept for its season", () => {
  values.clear();
  const [crucible, , sav1or] = episodeRows(7);
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, EP7, crucible), false);
  saveSeasonLock(SERIES.id, entryOf(sav1or), 1);
  // Another season of the same series keeps its own source.
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, { season: 2, episode: 1 }, crucible), false);
});

test("an episode without its own season entry counts against the series-wide one", () => {
  values.clear();
  saveSeasonLock(SERIES.id, entryOf(episodeRows(6)[2]), null);
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, EP7, episodeRows(7)[0]), true);
  assert.equal(readSeasonLock(SERIES.id, 1)?.lostOn, "1:7");
  assert.equal(readSeasonLock(SERIES.id, 1)?.bingeGroup, `torrentio|${SAV1OR}`);
});

test("a start that never tried the kept source does not count as a lost start", () => {
  values.clear();
  saveSeasonLock(SERIES.id, entryOf(episodeRows(6)[2]), 1);
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, EP7, episodeRows(7)[0], false), true);
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, EP8, episodeRows(8)[0], false), true);
  assert.equal(readSeasonLock(SERIES.id, 1)?.lostOn, undefined);
  assert.equal(readSeasonLock(SERIES.id, 1)?.bingeGroup, `torrentio|${SAV1OR}`);
  // With nothing kept it may still become the season's first source, as any automatic start.
  values.clear();
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, EP7, episodeRows(7)[0], false), false);
});

test("a resume of the kept source itself keeps it fresh", () => {
  values.clear();
  saveSeasonLock(SERIES.id, entryOf(episodeRows(6)[2]), 1);
  const daysAgo = Date.now() - 100 * 24 * 60 * 60 * 1000;
  values.set(
    "harbor.season-lock.v1",
    values.get("harbor.season-lock.v1")!.replace(/"savedAt":\d+/, `"savedAt":${daysAgo}`),
  );
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, EP7, episodeRows(7)[2], false), true);
  assert.ok(readSeasonLock(SERIES.id, 1)!.savedAt > daysAgo);
});

test("a kept source that loses the automatic start on two episodes is let go", () => {
  values.clear();
  saveSeasonLock(SERIES.id, entryOf(episodeRows(6)[2]), 1);
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, EP7, episodeRows(7)[0]), true);
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, EP8, episodeRows(8)[0]), false);
});

test("a kept source that starts again in between still counts the start it lost", () => {
  values.clear();
  saveSeasonLock(SERIES.id, entryOf(episodeRows(6)[2]), 1);
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, EP7, episodeRows(7)[0]), true);
  // Episode 8 starts on the kept source, which then fails in the player.
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, EP8, episodeRows(8)[2]), true);
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, EP8, episodeRows(8)[0]), false);
});

test("an automatic start of the kept source keeps it fresh without replacing it", () => {
  values.clear();
  saveSeasonLock(SERIES.id, entryOf(episodeRows(6)[2]), 1);
  const daysAgo = Date.now() - 100 * 24 * 60 * 60 * 1000;
  values.set(
    "harbor.season-lock.v1",
    values.get("harbor.season-lock.v1")!.replace(/"savedAt":\d+/, `"savedAt":${daysAgo}`),
  );
  assert.equal(keepSeasonLockOnAutomaticPlay(SERIES, EP7, episodeRows(7)[2]), true);
  const kept = readSeasonLock(SERIES.id, 1);
  assert.ok(kept!.savedAt > daysAgo);
  assert.equal(kept?.bingeGroup, `torrentio|${SAV1OR}`);
});

test("an anime entry's kept source is counted per episode number under the key the picker reads", () => {
  values.clear();
  const anime = { id: "kitsu:11937", type: "anime" };
  const [crucible, , sav1or] = episodeRows(7);
  // A per-season entry the picker never reads for an anime id.
  saveSeasonLock(anime.id, entryOf(crucible), 1);
  saveChosenSeasonSource(anime, { season: 1 }, entryOf(sav1or));
  assert.equal(keepSeasonLockOnAutomaticPlay(anime, EP7, crucible), true);
  // The same episode, reached with another season number.
  assert.equal(keepSeasonLockOnAutomaticPlay(anime, { season: 2, episode: 7 }, crucible), true);
  assert.equal(keepSeasonLockOnAutomaticPlay(anime, EP8, crucible), false);
});

test("a source switched to inside the player is what the next episode starts on", async () => {
  values.clear();
  // The first episode started by itself on Harbor's own pick, which became the kept source.
  const [crucible6, , sav1or6] = episodeRows(6);
  history.savePlayback(SERIES.id, entryOf(crucible6), 1, 6);
  saveSeasonLock(SERIES.id, entryOf(crucible6), 1);
  assert.equal(torrentOf(firstAutomaticStart(7)), CRUCIBLE);

  const h = switcherHarness();
  const api = h.harness.render(h.params(SERIES, { season: 1, episode: 6 }, saveChosenSeasonSource));
  await api.onSwitchStream(sav1or6);

  assert.equal(readSeasonLock(SERIES.id, 1)?.bingeGroup, `torrentio|${SAV1OR}`);
  // The same torrent, not its twin with the same file name and release group.
  assert.equal(torrentOf(firstAutomaticStart(7)), SAV1OR);
  h.harness.unmount();
});

test("an in-player switch is kept for the season of the episode playing now", async () => {
  values.clear();
  const h = switcherHarness();
  h.harness.render(h.params(SERIES, { season: 1, episode: 12 }, saveChosenSeasonSource));
  // The player moved on to the next season without leaving.
  const api = h.harness.render(h.params(SERIES, { season: 2, episode: 1 }, saveChosenSeasonSource));
  await api.onSwitchStream(episodeRows(1)[2]);
  assert.equal(readSeasonLock(SERIES.id, 2)?.bingeGroup, `torrentio|${SAV1OR}`);
  assert.equal(readSeasonLock(SERIES.id, 1), null);
  h.harness.unmount();
});

for (const [what, resolveOk, loadOk] of [
  ["fails to resolve", false, true],
  ["fails to load", true, false],
] as const) {
  test(`an in-player switch that ${what} does not replace the kept source`, async () => {
    values.clear();
    const [crucible6, , sav1or6] = episodeRows(6);
    saveSeasonLock(SERIES.id, entryOf(crucible6), 1);
    const h = switcherHarness(resolveOk, loadOk);
    const api = h.harness.render(
      h.params(SERIES, { season: 1, episode: 6 }, saveChosenSeasonSource),
    );
    await api.onSwitchStream(sav1or6);
    assert.equal(readSeasonLock(SERIES.id, 1)?.bingeGroup, `torrentio|${CRUCIBLE}`);
    h.harness.unmount();
  });
}

test("a live channel switched inside the player is never kept as a season source", async () => {
  values.clear();
  const calls: unknown[] = [];
  const h = switcherHarness();
  const api = h.harness.render(
    h.params({ id: "iptv:one", type: "tv", name: "Channel" }, undefined, ((...args: unknown[]) =>
      calls.push(args)) as unknown as typeof saveChosenSeasonSource),
  );
  await api.onSwitchStream(episodeRows(6)[0]);
  assert.deepEqual(calls, []);
  h.harness.unmount();
});

/** The source page's play handler with the real lock store, wired the way the picker wires it. */
function pickerHarness(args: {
  episode?: { season: number; episode: number };
  resolveOk?: (stream: { url: string }) => boolean;
  seasonLock?: boolean;
}) {
  const episode = args.episode ?? EP7;
  const opened: unknown[] = [];
  const h = hookHarness("src/views/play-picker/use-pick-handler.ts", "usePickHandler", {
    "@/lib/player/live-src": { isLivePlaybackSrc: () => false },
    "@/lib/streams/episode-file": {
      playbackEpisodeSpan: () => undefined,
      verifiedPlaybackFileName: () => undefined,
    },
    "@/lib/debrid/playback-preparation": { invalidatePreparedDebridLink() {} },
    "@/lib/playback-history": { savePlayback() {} },
    "@/lib/season-lock": seasonLock,
    "@/lib/dead-streams": { markStreamDead() {}, recordStubEvent() {} },
    "@/lib/torrent/stremio-stream": {
      engineP2pEligible: () => false,
      isHostedTorrentServerUrl: () => false,
    },
    "@/lib/streams/cached": { hasUncachedMarker: () => false },
    "@/lib/streams/p2p-prewarm": { PLAY_PREWARM_ABANDON_MS: 30_000, prewarmP2pStream() {} },
    "@/lib/streams/preflight": { preflightCheck: async () => ({ ok: true }) },
    "@/lib/streams/resolve": {
      resolveStream: async (stream: { url: string }) =>
        (args.resolveOk?.(stream) ?? true)
          ? { ok: true, via: "direct", data: { url: stream.url } }
          : { ok: false, code: "no-source" },
      shouldPreferP2pDownload: () => false,
    },
    "@/lib/streams/playback-redirect": {
      resolvePlaybackRedirect: async ({ url }: { url: string }) => url,
    },
    "@/lib/perf/playback-trace": {
      beginPlaybackTrace: () => "fixture",
      finishPlaybackTrace() {},
      markPlaybackTrace() {},
    },
    "@/lib/stream-proxy": { registerStreamProxy() {}, unregisterStreamProxy() {} },
    "@/lib/together/build-invite": { buildPlayInvite() {} },
    "@/lib/providers/kitsu": { parseKitsuId: () => null },
    "@/lib/streams/anime-identity-core": { splitFranchiseDisplaySeason: () => null },
    "@/lib/window": { openInAppBrowser() {}, openUrl() {} },
    "@/lib/download/downloads-store": { enqueueDownload: async () => {} },
    "@/lib/download/season-download": { downloadSeasonFromPack() {} },
    "@/lib/download/season-pack": { isDownloadableSeasonPack: () => false },
    "./picker-utils": {
      formatStreamQuality: () => "1080p",
      isDebridFailure: () => false,
      playError: (code: string) => ({ code }),
      streamIdentity: () => "fixture",
    },
  });
  const noop = () => {};
  const api = h.render({
    meta: SERIES,
    episode,
    debrids: [],
    isCached: () => true,
    streamMode: "both",
    p2pAutoConsent: true,
    seasonLock: args.seasonLock ?? true,
    keepSeasonLock: (stream: ReturnType<typeof row>) =>
      keepSeasonLockOnAutomaticPlay(SERIES, episode, stream),
    inSession: false,
    inviteSentRef: { current: null },
    openPlayer: (src: unknown) => opened.push(src),
    intent: "play",
    autoActive: true,
    autoAttemptIdx: 0,
    autoCandidatesLength: 3,
    autoFiredRef: { current: false },
    setAutoAttemptIdx: noop,
    setAutoExhausted: noop,
    setFailedStreams: noop,
    setResolveError: noop,
    setResolving: noop,
  });
  return { ...h, api, opened };
}
const keptTorrent = () => readSeasonLock(SERIES.id, 1)?.bingeGroup?.split("|")[1] ?? null;

test("an automatic fallback that plays once does not replace the kept source", async () => {
  values.clear();
  saveSeasonLock(SERIES.id, entryOf(episodeRows(6)[2]), 1);
  const h = pickerHarness({});
  h.api.onPlay(episodeRows(7)[1], true, false, true);
  await flushPromises();
  assert.equal(h.opened.length, 1);
  assert.equal(keptTorrent(), SAV1OR);
  h.unmount();
  // The next episode starts on the kept source again.
  assert.equal(torrentOf(firstAutomaticStart(8)), SAV1OR);
});

/** One automatic start on the source page: each stream in turn, as a failed start falls back. */
async function automaticStarts(episode: { season: number; episode: number }, streams: number[]) {
  for (const index of streams) {
    const h = pickerHarness({ episode });
    h.api.onPlay(episodeRows(episode.episode)[index], true, false, true);
    await flushPromises();
    h.unmount();
  }
}

test("a kept source that fails on the next episode too gives the season to what plays", async () => {
  values.clear();
  saveSeasonLock(SERIES.id, entryOf(episodeRows(6)[2]), 1);
  await automaticStarts(EP7, [0]);
  await automaticStarts(EP8, [0]);
  assert.equal(keptTorrent(), CRUCIBLE);
});

test("a kept source that opens but dies in the player on two episodes is let go", async () => {
  values.clear();
  saveSeasonLock(SERIES.id, entryOf(episodeRows(6)[2]), 1);
  // Each episode opens on the kept source, the player gives up on it, and a fallback plays.
  await automaticStarts(EP7, [2, 0]);
  assert.equal(keptTorrent(), SAV1OR);
  await automaticStarts(EP8, [2, 0]);
  assert.equal(keptTorrent(), CRUCIBLE);
  await automaticStarts(EP9, [0]);
  assert.equal(keptTorrent(), CRUCIBLE);
});

test("a pick by the user starts the count of lost starts over", async () => {
  values.clear();
  saveSeasonLock(SERIES.id, entryOf(episodeRows(6)[2]), 1);
  await automaticStarts(EP7, [0]);
  const h = pickerHarness({ episode: EP8 });
  h.api.onPlay(episodeRows(8)[2]);
  await flushPromises();
  h.unmount();
  await automaticStarts(EP9, [0]);
  assert.equal(keptTorrent(), SAV1OR);
});

test("an automatic start becomes the kept source when nothing is kept yet", async () => {
  values.clear();
  const h = pickerHarness({});
  h.api.onPlay(episodeRows(7)[0], true, false, true);
  await flushPromises();
  assert.equal(keptTorrent(), CRUCIBLE);
  h.unmount();
});

test("a source the user picks on the source page always becomes the kept source", async () => {
  values.clear();
  saveSeasonLock(SERIES.id, entryOf(episodeRows(6)[2]), 1);
  const h = pickerHarness({});
  h.api.onPlay(episodeRows(7)[1]);
  await flushPromises();
  assert.equal(keptTorrent(), SAV1OR_TWIN);
  h.unmount();
});

test("with the setting off the source page keeps nothing for the season", async () => {
  values.clear();
  const h = pickerHarness({ seasonLock: false });
  h.api.onPlay(episodeRows(7)[0]);
  await flushPromises();
  assert.equal(h.opened.length, 1);
  assert.equal(values.has("harbor.season-lock.v1"), false);
  h.unmount();
});

/** The check Big Picture hands the play handler for episode 7. */
function bigPictureKeepCheck(hostSourceForMedia: unknown = null) {
  let handed: { keepSeasonLock?: (stream: unknown) => boolean } = {};
  const h = hookHarness("src/views/big-picture/use-bp-stream-play.ts", "useBpStreamPlay", {
    "@/lib/profiles": { useActiveKid: () => null },
    "@/lib/settings": {
      useSettings: () => ({ settings: { seasonSourceLock: true }, update() {} }),
    },
    "@/lib/together/provider": {
      useTogether: () => ({ snapshot: { state: "idle" }, wasInvitedTo: () => false }),
    },
    "@/lib/view": { useView: () => ({ openPlayer() {} }) },
    "@/lib/player/live-src": { isLivePlaybackSrc: () => false },
    "@/lib/season-lock": seasonLock,
    "@/views/play-picker/picker-utils": { playError: () => null, streamIdentity: () => "fixture" },
    "@/lib/playback-history": history,
    "@/views/play-picker/use-auto-candidates": { useAutoCandidates: () => [] },
    "@/views/play-picker/use-auto-fire": { useAutoFire() {} },
    "@/views/play-picker/use-pick-handler": {
      usePickHandler: (params: typeof handed) => {
        handed = params;
        return { onPlay() {}, abortResolve() {} };
      },
    },
    "@/views/play-picker/use-room-invite": {
      useRoomInvite: () => ({
        inviteKey: "",
        inviteSentRef: { current: null },
        hostSourceForMedia,
      }),
    },
  });
  const listed = episodeRows(7);
  h.render({
    meta: SERIES,
    episode: EP7,
    s: {
      sourceEntry: readSeasonLock(SERIES.id, 1),
      previousPlayback: null,
      result: { picker: { all: listed, primary: listed[0] } },
      streams: listed,
      addons: [],
      isCached: () => true,
      preferredLangs: [],
      done: true,
    },
  });
  h.unmount();
  return handed.keepSeasonLock;
}

test("Big Picture protects the kept source from an automatic fallback the same way", () => {
  values.clear();
  const [crucible, , sav1or] = episodeRows(7);
  saveSeasonLock(SERIES.id, entryOf(episodeRows(6)[2]), 1);
  assert.equal(bigPictureKeepCheck()?.(sav1or), true);
  assert.equal(bigPictureKeepCheck()?.(crucible), true);
  assert.equal(readSeasonLock(SERIES.id, 1)?.lostOn, "1:7");
});

test("a room guest's start on the host's source does not count against the kept source", () => {
  values.clear();
  const [crucible] = episodeRows(7);
  const hostSource = { infoHash: CRUCIBLE };
  // With nothing kept the guest's start may become the season's source, as before.
  assert.equal(bigPictureKeepCheck(hostSource)?.(crucible), false);
  saveSeasonLock(SERIES.id, entryOf(episodeRows(6)[2]), 1);
  assert.equal(bigPictureKeepCheck(hostSource)?.(crucible), true);
  assert.equal(bigPictureKeepCheck(hostSource)?.(crucible), true);
  assert.equal(readSeasonLock(SERIES.id, 1)?.lostOn, undefined);
  assert.equal(readSeasonLock(SERIES.id, 1)?.bingeGroup, `torrentio|${SAV1OR}`);
});
