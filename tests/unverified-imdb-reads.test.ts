// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import { createElement } from "react";
import * as episodeProgress from "../src/lib/episode-progress.ts";
import { initialPlayerSnapshot } from "../src/lib/player/bridge.ts";
import { ORIGINAL_AUDIO_LANG } from "../src/lib/player/audio-language.ts";
import { seekrQueryFor } from "../src/lib/seekr.ts";
import { simklWatchedForId } from "../src/lib/simkl/list-status.ts";
import { useStateOf } from "../src/lib/use-state-of.ts";
import { buildContext } from "../src/views/player/hooks/use-auto-sync.helpers.ts";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const meta = { id: "mx:507:show", type: "series" as const, name: "Show" };

/** The episodes marked as seen after each step when Trakt, Nuvio and Simkl each know one of `tt9`. */
async function seenEpisodes(...steps: (boolean | undefined)[]) {
  let simklAnswers = true;
  const { usePlayerWatched } = evaluateModule(
    "src/views/player/hooks/use-player-watched.ts",
    quietImports({
      "@/lib/episode-progress": episodeProgress,
      "@/lib/manual-watched": {
        manualWatchedVersion: () => 0,
        subscribeManualWatched: () => () => {},
      },
      "@/lib/simkl/list-status": {
        loadSimklWatchedMap: async () => {
          if (!simklAnswers) throw new Error("offline");
          return new Map([["tt9", new Set(["1:4"])]]);
        },
        simklWatchedForId,
      },
      "@/lib/simkl/provider": { useSimkl: () => ({ isConnected: true }) },
      "@/lib/trakt/history": { fetchWatchedKeySet: async () => new Set(["imdb:tt9:1:2"]) },
      "@/lib/trakt/provider": { useTrakt: () => ({ isConnected: true }) },
      "@/lib/publicmetadb/provider": { usePublicMetaDb: () => ({ isConnected: false }) },
      "@/lib/nuvio/nuvio-client": {
        getNuvioAccountId: () => "account",
        isNuvioProviderActive: () => true,
      },
      "@/lib/nuvio/nuvio-sync": {
        resolveNuvioProfileIndex: () => 0,
        readCachedWatchProgress: () => [
          { content_id: "tt9", season: 1, episode: 3, progress_seconds: 99, duration_seconds: 100 },
        ],
      },
      "@/lib/settings": { useSettings: () => ({ settings: {} }) },
      "@/lib/watched-threshold": { isAnimePlayback: () => false, watchedThreshold: () => 85 },
      "@/lib/use-state-of": { useStateOf },
    }),
  );
  let watchedFor: (episode: object) => boolean;
  const Player = ({ verified }: { verified?: boolean }) => {
    const params = { meta, authKey: null, imdbId: "tt9", imdbIdVerified: verified, enabled: true };
    ({ watchedFor } = usePlayerWatched(params));
    return null;
  };
  const seen: number[][] = [];
  await withDomPage(async (page) => {
    for (const verified of steps) {
      await page.render(createElement(Player, { verified }));
      seen.push([1, 2, 3, 4].filter((episode) => watchedFor({ season: 1, episode, name: "" })));
      simklAnswers = false;
    }
  });
  return seen;
}

test("the player marks nothing as seen under a guessed IMDb id", async () => {
  assert.deepEqual(await seenEpisodes(false), [[]]);
  assert.deepEqual(await seenEpisodes(true), [[2, 3, 4]]);
  assert.deepEqual(await seenEpisodes(undefined), [[2, 3, 4]]);
  assert.deepEqual(await seenEpisodes(true, false), [[2, 3, 4], []], "what was known is dropped");
});

test("no age rating is shown for a guessed IMDb id", async () => {
  const shown = async (verified: boolean | undefined) => {
    const asked: string[] = [];
    const { useContentAdvisory } = evaluateModule(
      "src/views/player/hooks/use-content-advisory.ts",
      quietImports({
        "@/lib/player/content-advisory-ignore": { isAdvisoryIgnored: () => false },
        "@/lib/providers/harbor-imdb": {
          harborImdbParental: async (id: string) => {
            asked.push(id);
            return [{ category: "Violence", severity: "Mild" }];
          },
          harborImdbMpaRating: () => "R",
        },
      }),
    );
    let advisory: { categories: unknown[]; imdbId: string | null; mpaRating: string | null };
    const Player = () => {
      advisory = useContentAdvisory(true, "tt9", verified, "https://cdn.example/1", true);
      return null;
    };
    await withDomPage((page) => page.render(createElement(Player)));
    const { categories, imdbId, mpaRating } = advisory!;
    return [asked, categories.length, imdbId, mpaRating];
  };
  assert.deepEqual(await shown(false), [[], 0, null, null]);
  for (const known of [true, undefined])
    assert.deepEqual(await shown(known), [["tt9"], 1, "tt9", "R"]);
});

test("the original language is not looked up under a guessed IMDb id", async () => {
  const lookedUp = async (src: { imdbId?: string; imdbIdVerified?: boolean }, id = meta.id) => {
    const asked: unknown[] = [];
    const h = hookHarness(
      "src/views/player/hooks/use-track-autoload.ts",
      "useTrackAutoload",
      quietImports({
        "@/lib/player/audio-language": { ORIGINAL_AUDIO_LANG },
        "@/lib/providers/original-language": {
          resolveOriginalLanguage: async ({ imdbId }: { imdbId: string | null }) => {
            asked.push(imdbId);
            return "";
          },
        },
        "@/lib/providers/tmdb": { tmdbImdbId: async () => "tt5" },
        "@/lib/subtitles/addon-source": { gatherSubtitleAddons: async () => null },
        "@/lib/subtitles/autoload-run": {
          SubtitleAutoloadRunCoordinator: class {
            invalidate() {}
          },
        },
        "@/lib/subtitles/file-hints": { subtitleFileQuery: () => ({}) },
        "./use-local-subtitle-autoload": { useLocalSubtitleAutoload: () => ({ current: null }) },
      }),
      {
        window: {
          setTimeout: () => 1,
          clearTimeout() {},
          addEventListener() {},
          removeEventListener() {},
        },
      },
    );
    const params = {
      bridgeRef: { current: null },
      src: { meta: { ...meta, id }, url: "u", ...src },
      snap: initialPlayerSnapshot(),
      settings: { preferredAudioLangs: [ORIGINAL_AUDIO_LANG], tmdbKey: "k" },
      authKey: null,
    };
    for (let i = 0; i < 3; i++) {
      h.render(params);
      await flushPromises();
    }
    return asked.at(-1);
  };
  assert.equal(await lookedUp({ imdbId: "tt9", imdbIdVerified: false }), null);
  assert.equal(await lookedUp({ imdbId: "tt9", imdbIdVerified: true }), "tt9");
  assert.equal(await lookedUp({ imdbId: "tt9" }), "tt9");
  const found = await lookedUp({ imdbIdVerified: false }, "tmdb:tv:7");
  assert.equal(found, "tt5", "an id TMDB gives is no guess");
});

test("subtitle timing is not checked against the title of a guessed IMDb id", () => {
  const under = (imdbIdVerified: boolean | undefined) =>
    buildContext(
      { meta, url: "https://cdn.example/1", title: "Show", imdbId: "tt9", imdbIdVerified },
      initialPlayerSnapshot(),
      "http",
      [],
      { preferredLanguages: ["en"], format: "srt" },
    ).meta?.imdbId;
  assert.equal(under(false), undefined);
  for (const known of [true, undefined]) assert.equal(under(known), "tt9");
});

test("preview thumbnails are not looked up under a guessed IMDb id", () => {
  const query = (
    metaId: string,
    imdbIdVerified: boolean | undefined,
    episode?: object,
    imdbId = "tt9",
  ) =>
    seekrQueryFor({
      apiKey: "k",
      metaId,
      imdbId,
      imdbIdVerified,
      episode: episode as never,
      durationSec: 60,
    });
  const part = { season: 1, episode: 2 };
  assert.equal(query("mx:507:film", false), null);
  assert.equal(query(meta.id, false, part), null);
  assert.equal(query("tmdb:movie:603", false), "duration_ms=60000&tmdb_id=603");
  assert.equal(query("mx:507:film", false, undefined, "tmdb:movie:603"), null);
  for (const known of [true, undefined]) {
    assert.equal(query("mx:507:film", known), "duration_ms=60000&imdb_id=tt9");
    assert.equal(
      query(meta.id, known, part),
      "duration_ms=60000&show_imdb_id=tt9&season=1&episode=2",
    );
  }
});
