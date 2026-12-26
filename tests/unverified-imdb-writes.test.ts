// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import * as adReport from "../src/lib/ad-report/submit.ts";
import type { DownloadItem } from "../src/lib/download/downloads-store.ts";
import { downloadPlayerSrc } from "../src/lib/download/player-src.ts";
import { playerLoadIdentity } from "../src/lib/player/load-identity.ts";
import { isEndPromptCompletion, isPlaybackFinished } from "../src/lib/player/playback-end.ts";
import * as adFingerprint from "../src/lib/skip-intro/fingerprint.ts";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";
import { quietImports } from "./helpers/module-dom.ts";

const meta = { id: "mx:507:show", type: "series" as const, name: "Show" };
const episode = { season: 1, episode: 2 };
const watched = { status: "ended", positionSec: 1490, durationSec: 1500 };

const clock = {
  getPlaybackPosition: () => 1490,
  subscribePlaybackClock: () => () => {},
  subscribePlaybackCompletion: () => () => {},
};
const browser = () => ({
  addEventListener() {},
  removeEventListener() {},
  setInterval: () => 1,
  clearInterval() {},
  setTimeout: () => 1,
  clearTimeout() {},
});

const source = (imdbIdVerified: boolean | undefined) => ({
  meta,
  imdbId: "tt9",
  imdbIdVerified,
  episode,
  url: "https://video.example/episode",
});

async function simklWatch(imdbIdVerified: boolean | undefined) {
  const sent: Array<string | undefined> = [];
  const h = hookHarness(
    "src/lib/simkl/scrobble-hook.ts",
    "useSimklScrobble",
    {
      "./provider": { useSimkl: () => ({ isConnected: true }) },
      "./scrobble": {
        simklScrobble: async (...args: unknown[]) => {
          sent.push((args[4] as { imdb?: string }).imdb);
          return false;
        },
        buildBody: () => ({}),
      },
      "./scrobble-body": { animeIdentity: () => null },
      "./pending-sync": {
        recordPendingWatch: (_id: string, _episode: unknown, imdb?: string) => sent.push(imdb),
        clearPendingWatch() {},
      },
      "./record-watched": {
        recordWatchedFallback: async (...args: unknown[]) => {
          sent.push((args[2] as { imdb?: string }).imdb);
          return true;
        },
      },
      "@/lib/player/playback-clock": clock,
      "@/lib/player/playback-end": { isEndPromptCompletion },
      "@/lib/active-profile-id": { activeProfileId: () => "a" },
      "@/lib/settings": { useSettings: () => ({ settings: { simklScrobbleEnabled: true } }) },
      "./config": {},
      "./session": { getSession: () => ({ accessToken: "fixture" }) },
    },
    { window: browser() },
  );
  const src = source(imdbIdVerified);
  h.render({ src, snap: { ...watched, status: "playing" } });
  h.render({ src, snap: watched });
  await flushPromises();
  return sent;
}

test("a guessed IMDb id is not sent to Simkl", async () => {
  // The start, the queued watch, the stop and the history entry.
  assert.deepEqual(await simklWatch(false), [undefined, undefined, undefined, undefined]);
  assert.deepEqual(await simklWatch(true), ["tt9", "tt9", "tt9", "tt9"]);
  assert.deepEqual(await simklWatch(undefined), ["tt9", "tt9", "tt9", "tt9"]);
});

async function homeServerWrites(imdbIdVerified: boolean | undefined) {
  const writes: string[] = [];
  const connection = { id: "c", enabled: true, writeProgress: true, fanOut: true };
  const item = {
    id: "i",
    connectionId: "c",
    kind: "episode",
    identity: { imdbId: "tt9", ...episode },
  };
  const h = hookHarness(
    "src/lib/media-server/progress-sync.ts",
    "useMediaServerProgress",
    {
      "@/lib/active-profile-id": { activeProfileId: () => "a" },
      "@/lib/player/load-identity": { playerLoadIdentity },
      "@/lib/player/playback-clock": clock,
      "@/lib/player/playback-end": { isPlaybackFinished, isEndPromptCompletion },
      "@/lib/watched-threshold": {
        configuredWatchedThresholdForId: () => null,
        isAnimePlayback: () => false,
        watchedThresholdForId: () => 90,
      },
      "./connections": { mediaServerConnections: () => [connection] },
      "./index-store": {
        identityMatches: (a: { imdbId?: string }, b: { imdbId?: string }) => a.imdbId === b.imdbId,
        mediaServerItems: async () => [item],
      },
      "./sync": {
        mediaServerAdapter: () => ({
          setWatched: async () => void writes.push("watched"),
          reportProgress: async () => void writes.push("progress"),
        }),
      },
    },
    { window: browser() },
  );
  const src = source(imdbIdVerified);
  h.render({ src, snap: { status: "loading", positionSec: 0, durationSec: 0 } });
  h.render({ src, snap: { ...watched, status: "playing" } });
  h.render({ src, snap: watched });
  for (let i = 0; i < 8; i++) await flushPromises();
  return writes;
}

test("a guessed IMDb id marks nothing as watched on a home server", async () => {
  assert.deepEqual(await homeServerWrites(false), []);
  assert.ok((await homeServerWrites(true)).includes("watched"));
  assert.ok((await homeServerWrites(undefined)).includes("watched"));
});

async function publicMetaDbTargets(imdbIdVerified: boolean | undefined, movie: boolean) {
  const targets: unknown[] = [];
  const h = hookHarness(
    "src/lib/publicmetadb/scrobble-hook.ts",
    "usePublicMetaDbScrobble",
    {
      "@/lib/player/playback-clock": clock,
      "@/lib/settings": {
        useSettings: () => ({ settings: { publicmetadbScrobbleEnabled: true } }),
      },
      "./provider": { usePublicMetaDb: () => ({ isConnected: true }) },
      "./ids": {
        resolvePmdbTarget: async () => null,
        resolvePmdbEpisodeTarget: async (_id: string, _episode: unknown, imdb?: string) =>
          imdb ? { id_type: "imdb", id_value: imdb } : null,
      },
      "./scrobble": {
        startPmdbPlayback: () => ({ id: "p" }),
        endPmdbPlayback() {},
        syncPmdbPlayback() {},
      },
      "./pending-sync": {
        recordPendingResume: (target: unknown) => targets.push(target),
        syncPendingResume: async (target: unknown) => void targets.push(target),
      },
    },
    { window: browser() },
  );
  const src = {
    ...source(imdbIdVerified),
    ...(movie ? { meta: { ...meta, type: "movie" }, episode: undefined } : {}),
  };
  h.render({ src, snap: { ...watched, status: "playing" } });
  await flushPromises();
  h.render({ src, snap: watched });
  await flushPromises();
  return targets.map((target) => (target as { id_value?: string }).id_value);
}

test("a guessed IMDb id is not sent to PublicMetaDB", async () => {
  for (const movie of [true, false]) {
    assert.deepEqual(await publicMetaDbTargets(false, movie), []);
    assert.deepEqual(await publicMetaDbTargets(true, movie), ["tt9"]);
    assert.deepEqual(await publicMetaDbTargets(undefined, movie), ["tt9"]);
  }
});

const stream = { infoHash: "abc", fileIdx: 0 };

/** The title an ad is reported under from the player's button. */
async function adReportedUnder(imdbIdVerified: boolean | undefined) {
  let report: ((ranges: unknown[]) => Promise<boolean>) | undefined;
  const element = (type: unknown, props: { onSubmit?: typeof report }) => {
    if (type === "AdReportModal") report = props.onSubmit;
    return null;
  };
  const h = hookHarness(
    "src/components/player/ad-report-button.tsx",
    "AdReportButton",
    quietImports({
      "react/jsx-runtime": { jsx: element, jsxs: element, Fragment: "fragment" },
      "@/lib/i18n": { useT: () => (key: string) => key },
      "@/lib/settings": { useSettings: () => ({ settings: {} }) },
      "@/lib/ad-report/submit": adReport,
      "@/lib/skip-intro/fingerprint": adFingerprint,
      "@/views/player/should-show-adreport": { shouldShowAdReport: () => true },
      "./ad-report-modal": { AdReportModal: "AdReportModal" },
    }),
  );
  h.render({ meta, src: { ...source(imdbIdVerified), streamRef: stream }, skipSegments: [] });
  const original = globalThis.fetch;
  let sent: { content?: string } = {};
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    sent = JSON.parse(String(init.body));
    return new Response("{}");
  }) as typeof fetch;
  try {
    assert.equal(await report!([{ startSec: 10, endSec: 20 }]), true);
  } finally {
    globalThis.fetch = original;
  }
  return sent.content;
}

/** The title the player looks reported ads up under. */
function adsLookedUpUnder(imdbIdVerified: boolean | undefined) {
  let asked: string | undefined;
  const h = hookHarness(
    "src/lib/skip-intro/index.ts",
    "useAdSegments",
    quietImports({
      "./fingerprint": adFingerprint,
      "./adcorpus": {
        fetchAdSegments: async (content: string) => {
          asked = content;
          return [];
        },
      },
    }),
  );
  h.render(source(imdbIdVerified), stream, "https://video.example/episode", true);
  return asked;
}

test("an ad is reported and looked up under the title's own id when its IMDb id was a guess", async () => {
  assert.equal(await adReportedUnder(false), meta.id);
  assert.equal(adsLookedUpUnder(false), meta.id);
  for (const known of [true, undefined]) {
    assert.equal(await adReportedUnder(known), "tt9");
    assert.equal(adsLookedUpUnder(known), "tt9");
  }
});

test("a downloaded title keeps whether its IMDb id was a guess", () => {
  const item = { path: "C:\\dl\\show.mkv", title: "Show", subtitle: null } as DownloadItem;
  const guessed = downloadPlayerSrc(meta, undefined, item, {
    imdbId: "tt9",
    imdbIdVerified: false,
  });
  assert.equal(guessed.imdbIdVerified, false);
});

test("a home-server copy keeps whether its IMDb id was a guess", () => {
  const args = {
    meta,
    imdbId: "tt9",
    imdbIdVerified: false,
    connection: { id: "c", provider: "plex", name: "Home" },
    item: { id: "i", versions: [], identity: {} },
    playback: { url: "https://home.example/1", versionId: "v", direct: true },
  };
  const h = hookHarness("src/lib/media-server/playback.ts", "mediaServerPlayerSrc", {
    "@/lib/i18n": { t: (key: string) => key },
    "./sync": {},
    "./connections": {},
    "./index-store": {},
    "./playback-policy": {},
  });
  const src = h.render(args);
  assert.equal(src.imdbId, "tt9");
  assert.equal(src.imdbIdVerified, false);
});
