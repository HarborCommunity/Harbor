import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import "./_localstorage-stub.ts";
import { completedEpisodeSource } from "../src/lib/download/completed-episode-source.ts";
import type { DownloadItem } from "../src/lib/download/downloads-store.ts";
import * as downloadSource from "../src/lib/download/player-src.ts";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import * as titleLookup from "../src/lib/streams/title-imdb-lookup.ts";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const meta = { id: "mx:507:show", type: "series" as const, name: "Show" };
const episode = { season: 1, episode: 2 };
const next = { season: 1, episode: 3 };
const listed = { ...meta, addonOrigin: { id: "mx", name: "MX" } };
const installed = [{ manifest: { id: "a", name: "A" }, transportUrl: "https://a.example" }];
const guess = { id: "tt9", verified: false, settled: true, pending: false };

type Element = { type: unknown; props: Record<string, any> };

/** The elements of one component in what a view returned. */
function findAll(node: unknown, type: string): Element[] {
  if (Array.isArray(node)) return node.flatMap((child) => findAll(child, type));
  if (!node || typeof node !== "object") return [];
  const element = node as Element;
  const name = typeof element.type === "function" ? element.type.name : element.type;
  return name === type ? [element] : findAll(element.props?.children, type);
}

const find = (node: unknown, type: string): Element | undefined => findAll(node, type)[0];

const element = (type: unknown, props: Record<string, any>): Element => ({ type, props });
const page = { setTimeout: () => 1, clearTimeout() {}, requestAnimationFrame: () => 1 };

/** Runs one view from source: what is not listed draws nothing and answers null. */
const view = (file: string, name: string, known: Record<string, unknown>, settings = {}) =>
  hookHarness(
    file,
    name,
    quietImports({
      "react/jsx-runtime": { jsx: element, jsxs: element, Fragment: "fragment" },
      "@/lib/i18n": { useT: () => (key: string) => key },
      "@/lib/auth": { useAuth: () => ({ authKey: "k" }) },
      "@/lib/debrid/registry": { useDebridClients: () => [], debridAccounts: () => [] },
      "@/lib/settings": { useSettings: () => ({ settings: { ...DEFAULT, ...settings } }) },
      ...known,
    }),
    { window: page },
  );

/** The hooks behind a stream list under both of the paths they are imported by. */
const listHooks = (hooks: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(hooks).flatMap(([file, module]) => [
      [`./play-picker/${file}`, module],
      [`@/views/play-picker/${file}`, module],
    ]),
  );

const stopped = new Error("the view got as far as its stream ids");

/** What a view hands to its lookup and to its stream ids, which is as far as it runs. */
function handedOver(run: (known: Record<string, unknown>) => void) {
  const seen: { addons?: unknown; episode?: unknown; pending?: unknown } = {};
  const known = {
    "@/lib/view": { useView: () => ({}) },
    "@/lib/together/provider": { useTogether: () => ({ snapshot: {} }) },
    ...listHooks({
      "use-addons": { useAddons: () => ({ addons: installed }) },
      "use-imdb-id": {
        useImdbId: (
          _meta: unknown,
          _key: unknown,
          options?: { addons?: unknown; episode?: unknown },
        ) => {
          seen.addons = options?.addons;
          seen.episode = options?.episode;
          return { id: null, verified: false, settled: false, pending: true };
        },
      },
      "use-stream-ids": {
        useStreamIds: (_meta: unknown, _episode: unknown, _id: unknown, pending?: boolean) => {
          seen.pending = pending;
          throw stopped;
        },
      },
    }),
  };
  assert.throws(
    () => run(known),
    (error) => error === stopped,
  );
  return seen;
}

const LISTS: Record<string, (known: Record<string, unknown>) => void> = {
  "the source picker": (known) =>
    view("src/views/play-picker.tsx", "PlayPicker", known).render({ meta, episode }),
  "the Big Picture source list": (known) =>
    view("src/views/big-picture/use-bp-streams.ts", "useBpStreams", known).render({
      meta,
      episode,
    }),
  "the episode panel's source list": (known) =>
    view("src/components/player/episode-panel/streams-view.tsx", "StreamsView", known).render({
      meta,
      episode,
    }),
  "the download of the next episode": (known) => {
    const panel = view(
      "src/components/player/episode-panel/pre-download-next.tsx",
      "PreDownloadNextEpisode",
      { ...known, "@/lib/download/downloads-store": { downloadsSnapshot: () => [] } },
      { autoPreDownloadNextEpisode: true },
    );
    const props = { meta, episode: next, currentEpisode: episode, currentStreamUrl: "" };
    panel.render(props);
    const search = find(panel.render(props), "MatchNextEpisodeSource");
    assert.ok(search, "it looks for a source");
    (search.type as (props: unknown) => unknown)(search.props);
  },
  "the Voyage preparation": (known) =>
    view("src/components/voyage/voyage-prefetch.tsx", "VoyagePrefetch", known).render({ meta }),
};

for (const [name, run] of Object.entries(LISTS)) {
  test(`${name} has a title looked up by name and waits for the answer`, () => {
    const { episode: asked, ...rest } = handedOver(run);
    assert.deepEqual(rest, { addons: installed, pending: true });
    const wanted: Record<string, unknown> = {
      "the download of the next episode": next,
      "the Voyage preparation": undefined,
    };
    assert.deepEqual(asked, name in wanted ? wanted[name] : episode);
  });
}

test("the Voyage preparation looks a title up for the addons it will ask", () => {
  const plugin = {
    manifest: { id: "p", name: "P", resources: ["stream"], types: ["movie"], idPrefixes: ["mx:"] },
    transportUrl: "harbor-plugin://p",
  };
  const asked = (pluginsBackground: boolean) => {
    let addons: unknown;
    const known = listHooks({
      "use-addons": { useAddons: () => ({ addons: [plugin, ...installed] }) },
      "use-imdb-id": {
        useImdbId: (_meta: unknown, _key: unknown, options?: { addons?: unknown }) => {
          addons = options?.addons;
          throw stopped;
        },
      },
    });
    const file = "src/components/voyage/voyage-prefetch.tsx";
    const h = view(
      file,
      "VoyagePrefetch",
      { ...known, "@/lib/streams/plugins": { isPluginAddon: (a: unknown) => a === plugin } },
      { pluginsBackground },
    );
    assert.throws(
      () => h.render({ meta }),
      (error) => error === stopped,
    );
    return addons;
  };
  assert.deepEqual(asked(false), installed);
  assert.deepEqual(asked(true), [plugin, ...installed]);
});

for (const name of [
  "the source picker",
  "the Big Picture source list",
  "the episode panel's source list",
]) {
  test(`${name} tells its source search that the title is still looked up`, () => {
    for (const pending of [true, false]) {
      let asked: { lookingUp?: boolean } | undefined;
      const run = () =>
        LISTS[name]({
          "@/lib/view": { useView: () => ({}), useScrollMemory() {} },
          "@/lib/together/provider": {
            useTogether: () => ({ snapshot: {}, wasInvitedTo: () => false }),
          },
          "@/lib/local-library/versions": { findLocalEpisodeVersions: () => [] },
          ...listHooks({
            "use-addons": { useAddons: () => ({ addons: installed }) },
            "use-imdb-id": { useImdbId: () => ({ ...guess, pending }) },
            "use-stream-ids": { useStreamIds: () => null },
            "use-pipeline-result": {
              usePipelineResult: (input: { lookingUp?: boolean }) => {
                asked = input;
                throw stopped;
              },
            },
          }),
        });
      assert.throws(run, (error) => error === stopped);
      assert.equal(asked?.lookingUp, pending);
    }
  });
}

test("Big Picture tells its source search whether the IMDb id is verified", () => {
  for (const verified of [true, false]) {
    let asked: { imdbIdVerified?: boolean } | undefined;
    const known = {
      "@/lib/together/provider": { useTogether: () => ({ snapshot: {} }) },
      ...listHooks({
        "use-addons": { useAddons: () => ({ addons: installed }) },
        "use-imdb-id": { useImdbId: () => ({ ...guess, verified }) },
        "use-stream-ids": { useStreamIds: () => ["tt9:1:2"] },
        "use-pipeline-result": {
          usePipelineResult: (input: { imdbIdVerified?: boolean }) => {
            asked = input;
            throw stopped;
          },
        },
      }),
    };
    const list = view("src/views/big-picture/use-bp-streams.ts", "useBpStreams", known);
    assert.throws(
      () => list.render({ meta, episode }),
      (error) => error === stopped,
    );
    assert.equal(asked?.imdbIdVerified, verified);
  }
});

/** What Big Picture offers beside its streams and how many addons it says it waits for. */
async function bigPicture(verified: boolean, ids: string[] | null, id = meta.id) {
  const asked: Record<string, unknown> = {};
  const addons = [
    { manifest: { id: "a", resources: ["stream"] } },
    { manifest: { id: "c", resources: ["catalog"] } },
  ];
  const h = view("src/views/big-picture/use-bp-streams.ts", "useBpStreams", {
    "@/lib/together/provider": { useTogether: () => ({ snapshot: {} }) },
    "@/lib/local-library/versions": {
      findLocalEpisodeVersions: (
        _season: number,
        _episode: number,
        _tmdb: unknown,
        imdb: unknown,
      ) => void (asked.file = imdb),
    },
    "@/lib/media-server/index-store": { mediaServerItems: async () => [] },
    "@/lib/media-server/connections": { mediaServerConnections: () => [] },
    "@/lib/media-server/selectors": {
      matchingServerItems: (_items: unknown, identity: { imdbId?: string }) => {
        asked.server = identity.imdbId;
        return [];
      },
      serverPlayableCopies: () => [],
    },
    "./use-bp-stream-filters": { useBpStreamFilters: () => ({ total: 0 }) },
    ...listHooks({
      "use-addons": { useAddons: () => ({ addons }) },
      "use-imdb-id": { useImdbId: () => ({ ...guess, verified }) },
      "use-stream-ids": { useStreamIds: () => ids },
      "use-pipeline-result": { usePipelineResult: () => ({ pipelineDone: false }) },
    }),
  });
  const { pendingAddonCount } = h.render({ meta: { ...meta, id }, episode });
  await flushPromises();
  return { ...asked, pendingAddonCount } as Record<string, unknown>;
}

test("Big Picture offers no file and no home-server copy under a guessed IMDb id", async () => {
  const known = await bigPicture(true, []);
  assert.deepEqual([known.file, known.server], ["tt9", "tt9"]);
  const guessed = await bigPicture(false, []);
  assert.deepEqual([guessed.file, guessed.server], [undefined, undefined]);
  const byTmdb = await bigPicture(false, [], "tmdb:tv:7");
  assert.deepEqual(
    [byTmdb.file, byTmdb.server],
    [null, undefined],
    "its TMDB id still finds files",
  );
});

test("Big Picture counts the addons it waits for only once they are asked", async () => {
  assert.equal((await bigPicture(false, null)).pendingAddonCount, 0);
  assert.equal((await bigPicture(false, ["tt9:1:2"])).pendingAddonCount, 1);
});

const saved = (at: { season: number; episode: number }) =>
  ({
    id: "d",
    metaId: meta.id,
    status: "done",
    path: "C:\\dl\\show.mkv",
    title: "Show",
    subtitle: null,
    ...at,
  }) as unknown as DownloadItem;

/** The real choice of a finished download, with the file on disk given. */
const onDisk = {
  completedEpisodeSource: (
    of: typeof meta,
    at: typeof episode,
    options: Parameters<typeof completedEpisodeSource>[2],
  ) => completedEpisodeSource(of, at, options, async () => ({ ...saved(at), metaId: of.id })),
};

type Opened = { imdbId?: string; imdbIdVerified?: boolean; autoFired?: boolean };
const marks = (opened: Opened[]) => opened.map((src) => [src.imdbId, src.imdbIdVerified]);

function picker(opened: Opened[], verified = false, looked: unknown[] = []) {
  return view(
    "src/views/play-picker.tsx",
    "PlayPicker",
    {
      "@/lib/view": {
        useScrollMemory() {},
        useView: () => ({ openPlayer: (src: Opened) => opened.push(src) }),
      },
      "@/lib/together/provider": {
        useTogether: () => ({ snapshot: {}, wasInvitedTo: () => false }),
      },
      "@/lib/remote/phone-playback": { startAsRequested: (src: unknown) => src },
      "@/lib/local-library/versions": {
        findLocalEpisodeVersions: (...args: unknown[]) => (looked.push(args[3]), []),
      },
      "@/lib/download/downloads-store": { completedDownloadFor: async () => saved(episode) },
      "@/lib/download/player-src": downloadSource,
      "./play-picker/use-remote-pick": { useRemotePick: () => ({}), usePlayRemoteMatch() {} },
      "./play-picker/use-room-invite": { useRoomInvite: () => ({}) },
      "./play-picker/use-pick-handler": { usePickHandler: () => ({}) },
      "./play-picker/use-auto-candidates": { useAutoCandidates: () => [] },
      "./play-picker/use-auto-fire": { useAutoFire: () => ({}) },
      "./play-picker/local-stream-card": { LocalStreamList: "LocalStreamList" },
      ...listHooks({
        "use-addons": { useAddons: () => ({ addons: installed }) },
        "use-imdb-id": { useImdbId: () => ({ ...guess, verified }) },
        "use-stream-ids": { useStreamIds: () => null },
        "use-pipeline-result": { usePipelineResult: () => ({ addonQuorum: {} }) },
      }),
    },
    { localPlaybackMode: "ask", subtitlePreselect: false },
  );
}

test("the picker starts a download with its IMDb id marked as a guess", async () => {
  const opened: Opened[] = [];
  const h = picker(opened);
  h.render({ meta, episode, autoPlay: true });
  await flushPromises();
  h.render({ meta, episode, autoPlay: true });
  assert.deepEqual(marks(opened), [["tt9", false]]);
  assert.equal(opened[0].autoFired, true);
});

test("a download picked by hand keeps its IMDb id marked as a guess", async () => {
  const opened: Opened[] = [];
  const h = picker(opened);
  h.render({ meta, episode });
  await flushPromises();
  const files = find(h.render({ meta, episode }), "LocalStreamList");
  assert.equal(files?.props.entries.length, 1);
  files!.props.onPlay(files!.props.entries[0]);
  assert.deepEqual(marks(opened), [["tt9", false]]);
});

test("the picker offers no local file under a guessed IMDb id", () => {
  const under = (verified: boolean, id = meta.id) => {
    const looked: unknown[] = [];
    picker([], verified, looked).render({ meta: { ...meta, id }, episode });
    return looked;
  };
  assert.deepEqual(under(true), ["tt9"]);
  assert.deepEqual(under(false), []);
  assert.deepEqual(under(false, "tmdb:tv:7"), [null], "its TMDB id still finds files");
});

test("a home-server copy picked in Big Picture keeps its IMDb id marked as a guess", async () => {
  const opened: Opened[] = [];
  const copy = { key: "k", connectionId: "c", itemId: "i", version: { id: "v" } };
  const h = view("src/views/big-picture/bp-streams.tsx", "BpStreams", {
    "./bp-i18n": { useBpT: () => (key: string) => key },
    "./use-bp-streams": {
      useBpStreams: () => ({
        imdbId: guess.id,
        imdbIdVerified: guess.verified,
        streams: [],
        localFiles: [],
        homeServerCopies: [copy],
        homeServerConnections: [{ id: "c" }],
        homeServerItems: [{ id: "i", connectionId: "c" }],
      }),
    },
    "./use-bp-stream-play": {
      useBpStreamPlay: () => ({ openLocal: (src: Opened) => opened.push(src) }),
    },
    "./bp-stream-row": { BpHomeServerRow: "BpHomeServerRow" },
    "@/hooks/use-media-server-health": { useMediaServerHealth: () => ({ c: "active" }) },
    "@/lib/media-server/playback": { createMediaServerPlayerSrc: async (args: Opened) => args },
    "@/views/play-picker/use-remote-pick": { useRemotePick: () => ({}), usePlayRemoteMatch() {} },
  });
  const row = find(h.render({ meta, episode, onClose() {} }), "BpHomeServerRow");
  assert.ok(row);
  row.props.onPick();
  await flushPromises();
  assert.deepEqual(marks(opened), [["tt9", false]]);
});

async function pickInPanel(current: { currentImdbId?: string; currentImdbIdVerified?: boolean }) {
  const opened: Opened[] = [];
  const listed = { ...next, imdbId: "tt5" };
  const h = view("src/components/player/episode-panel/index.tsx", "EpisodePanel", {
    "@/lib/view": {
      usePlayerNavigation: () => ({ replacePlayerSrc: (src: Opened) => opened.push(src) }),
    },
    "@/lib/queue": { useQueue: () => [] },
    "@/lib/download/downloads-store": { downloadsSnapshot: () => [saved(next)] },
    "@/lib/download/completed-episode-source": onDisk,
    "./queue-mode": { episodePanelQueueMode: () => ({}) },
    "./use-anime-entries": { useAnimeEntryBrowser: () => ({ entries: [] }) },
    "./use-season-browser": {
      useSeasonBrowser: () => ({
        seasons: [1],
        season: 1,
        episodes: [listed],
        imdbRatings: new Map(),
        absoluteFor: () => null,
      }),
    },
    "./episode-row": { EpisodeRow: "EpisodeRow" },
  });
  const tree = h.render({
    open: true,
    onClose() {},
    meta,
    currentEpisode: episode,
    ...current,
  });
  const row = find(tree, "EpisodeRow");
  assert.ok(row);
  row.props.onPlay();
  await flushPromises();
  return marks(opened);
}

test("a downloaded episode picked in the panel takes over whether the IMDb id was a guess", async () => {
  const current = { currentImdbId: "tt9", currentImdbIdVerified: false };
  assert.deepEqual(await pickInPanel(current), [["tt9", false]]);
  assert.deepEqual(await pickInPanel({ currentImdbIdVerified: false }), [["tt5", undefined]]);
});

/** Picks a stream for the next episode in the panel, which may be browsing another entry. */
async function pickStreamInPanel(activeMeta?: typeof meta) {
  const opened: Opened[] = [];
  const h = view(
    "src/components/player/episode-panel/index.tsx",
    "EpisodePanel",
    {
      "@/lib/view": {
        usePlayerNavigation: () => ({ replacePlayerSrc: (src: Opened) => opened.push(src) }),
      },
      "@/lib/queue": { useQueue: () => [] },
      "@/lib/download/downloads-store": { downloadsSnapshot: () => [] },
      "@/lib/local-library/episode-playback": {
        planSeriesEpisodePlayback: async () => ({ decision: { kind: "online" } }),
      },
      "@/lib/local-library/playback": {
        playLocalAware: ({ playStream }: { playStream: () => void }) => playStream(),
      },
      "@/lib/streams/resolve": {
        resolveStream: async () => ({ ok: true, via: "direct", data: { url: "u2" } }),
      },
      "./queue-mode": { episodePanelQueueMode: () => ({}) },
      "./use-anime-entries": { useAnimeEntryBrowser: () => ({ entries: [], activeMeta }) },
      "./use-season-browser": {
        useSeasonBrowser: () => ({
          seasons: [1],
          season: 1,
          episodes: [next],
          imdbRatings: new Map(),
          absoluteFor: () => null,
        }),
      },
      "./episode-row": { EpisodeRow: "EpisodeRow" },
      "./streams-view": { StreamsView: "StreamsView" },
    },
    { instantPlay: false },
  );
  const props = {
    open: true,
    onClose() {},
    meta,
    currentEpisode: episode,
    currentImdbId: "tt9",
    currentImdbIdVerified: false,
  };
  h.render(props);
  find(h.render(props), "EpisodeRow")!.props.onPlay();
  await flushPromises();
  const list = find(h.render(props), "StreamsView");
  assert.ok(list, "the panel lists the streams of that episode");
  await list.props.onPick({ url: "u2", title: "Show" });
  return marks(opened);
}

test("a stream picked in the panel takes over the IMDb id and whether it was a guess", async () => {
  assert.deepEqual(await pickStreamInPanel(), [["tt9", false]]);
});

test("a stream picked from another entry leaves the IMDb id of this one behind", async () => {
  const other = { ...meta, id: "mx:508:show" };
  assert.deepEqual(await pickStreamInPanel(other), [[undefined, undefined]]);
});

test("a source list prepared by Voyage is marked with the id the title was found under", async () => {
  const stored: unknown[][] = [];
  const h = view("src/components/voyage/voyage-prefetch.tsx", "VoyagePrefetch", {
    ...listHooks({
      "use-addons": { useAddons: () => ({ addons: installed }) },
      "use-imdb-id": { useImdbId: () => guess },
      "use-stream-ids": { useStreamIds: () => ["mx:507:show", "tt9"] },
    }),
    "@/lib/picker-cache": {
      buildPickerConfigHash: () => "hash",
      getPickerCache: () => null,
      setPickerCache: (...args: unknown[]) => stored.push(args),
    },
    "@/lib/streams/stream-ids": { hasAnimeStreamIds: () => false },
    "@/lib/streams/title-imdb-lookup": titleLookup,
    "@/lib/streams/pipeline": {
      runPipeline: async (_input: unknown, _signal: unknown, onPartial: (r: unknown) => void) => {
        const result = { picker: { all: [{}] }, raw: { addon: [] } };
        onPartial(result);
        return result;
      },
    },
  });
  h.render({ meta: { ...listed, type: "movie" } });
  await flushPromises();
  assert.deepEqual(
    stored.map((args) => [args[4], args[6]]),
    [
      [false, "tt9"],
      [true, "tt9"],
    ],
  );
});

/** Every IMDb id the switcher searched under and what it stored, for lookups that answer in this order. */
async function switcherSearches(imdbIds: Array<string | null>, shown: object = listed) {
  const lists = new Map<string, string | undefined>();
  const ran: unknown[] = [];
  const stored: unknown[][] = [];
  const h = view(
    "src/components/player/stream-switcher/use-switcher-refresh.ts",
    "useSwitcherRefresh",
    {
      ...listHooks({
        "use-addons": { useAddons: () => ({ addons: installed }) },
        "use-stream-ids": { useStreamIds: () => ["mx:507:show:1:2"] },
      }),
      "@/lib/picker-cache": {
        buildPickerConfigHash: () => "hash",
        getPickerCache: (_meta: unknown, _episode: unknown, _hash: string, found?: string) =>
          lists.has("list") && (!found || lists.get("list") === found) ? { complete: true } : null,
        setPickerCache: (...args: any[]) => {
          stored.push([args[4], args[6]]);
          lists.set("list", args[6]);
        },
      },
      "@/lib/streams/stream-ids": { hasAnimeStreamIds: () => false },
      "@/lib/streams/title-imdb-lookup": titleLookup,
      "@/lib/streams/episode-pipeline-input": { buildEpisodePipelineInput: (input: any) => input },
      "@/lib/streams/pipeline": {
        runPipeline: async (
          input: { imdbId: string | null },
          _signal: unknown,
          onPartial: (r: unknown) => void,
        ) => {
          ran.push(input.imdbId);
          const result = { picker: { all: [{}] }, raw: { addon: [] } };
          onPartial(result);
          return result;
        },
      },
    },
  );
  const settings = { meta: shown, episode, imdbIdVerified: false, active: true };
  for (const imdbId of imdbIds) {
    h.render({ ...settings, imdbId });
    await flushPromises();
  }
  return { ran, stored };
}

test("the stream switcher searches again once the title was found", async () => {
  const { ran, stored } = await switcherSearches([null, null, "tt9", "tt9"]);
  assert.deepEqual(ran, [null, "tt9"]);
  assert.deepEqual(stored, [
    [false, undefined],
    [true, undefined],
    [false, "tt9"],
    [true, "tt9"],
  ]);
});

test("the stream switcher keeps to an episode's own streams", async () => {
  const streams = [{ url: "https://a.test/2.mp4" }];
  const videos = [
    { season: 1, episode: 1 },
    { season: 1, episode: 2, streams },
  ];
  const { ran, stored } = await switcherSearches([null, "tt9"], { ...listed, videos });
  assert.deepEqual(ran, [null]);
  assert.deepEqual(stored, [
    [false, undefined],
    [true, undefined],
  ]);
});

test("the player tells its episode panel whether the IMDb id was a guess", async () => {
  let panel: Record<string, unknown> | undefined;
  const { PanelsLayer } = evaluateModule(
    "src/views/player/panels-layer.tsx",
    quietImports({
      "@/lib/i18n": { useT: () => (key: string) => key },
      "@/components/player/episode-panel": {
        EpisodePanel: (props: Record<string, unknown>) => {
          panel = props;
          return null;
        },
      },
    }),
  );
  const { PlayerOverlayLayers } = evaluateModule(
    "src/views/player/player-overlay-layers.tsx",
    quietImports({ "./panels-layer": { PanelsLayer } }),
  );
  await withDomPage(async (dom) => {
    await dom.render(
      React.createElement(PlayerOverlayLayers, {
        tenFoot: true,
        loaderActive: true,
        isSeriesPlayback: true,
        src: { meta, episode, url: "u", imdbId: "tt9", imdbIdVerified: false },
        snap: { subtitleTracks: [] },
        cast: {},
        liveOverlay: {},
        bridgeRef: { current: null },
      }),
    );
  });
  assert.equal(panel?.currentImdbId, "tt9");
  assert.equal(panel?.currentImdbIdVerified, false);
});

async function goTo(target: Record<string, unknown>, adjacent: Record<string, unknown> = {}) {
  const opened: Opened[] = [];
  const h = hookHarness(
    "src/views/player/hooks/use-episode-navigation.ts",
    "useEpisodeNavigation",
    quietImports({
      "@/lib/series-episodes": {
        fetchAdjacentEpisodes: async () => ({ prev: null, next: target, ...adjacent }),
      },
      "@/lib/download/completed-episode-source": onDisk,
    }),
  );
  const params = {
    src: { meta, episode, url: "u", imdbId: "tt9", imdbIdVerified: false },
    settings: DEFAULT,
    isHost: true,
    openPicker: () => assert.fail("the download plays"),
    replacePlayerSrc: (src: Opened) => opened.push(src),
  };
  h.render(params);
  await flushPromises();
  h.render(params).goToEpisode(target);
  await flushPromises();
  return marks(opened);
}

test("the next downloaded episode takes over whether the IMDb id was a guess", async () => {
  assert.deepEqual(await goTo(next), [["tt9", false]]);
});

test("the guess is left behind when the next episode belongs to another entry", async () => {
  const other = { ...meta, id: "mx:508:show" };
  const target = { ...next, sourceMetaId: other.id, imdbId: "tt5" };
  assert.deepEqual(await goTo(target, { nextMeta: other }), [["tt5", undefined]]);
});

test("no copy of another episode is looked for under a guessed IMDb id", async () => {
  const under = async (verified: boolean | undefined) => {
    const asked: unknown[] = [];
    const plans = {
      "@/lib/local-library/episode-playback": {
        planSeriesEpisodePlayback: async ({ imdbId }: { imdbId?: string }) => {
          asked.push(imdbId);
          return { decision: { kind: "online" } };
        },
      },
    };
    const player = hookHarness(
      "src/views/player/hooks/use-episode-navigation.ts",
      "useEpisodeNavigation",
      quietImports({
        "@/lib/series-episodes": { fetchAdjacentEpisodes: async () => ({ prev: null, next }) },
        "@/lib/download/completed-episode-source": { completedEpisodeSource: async () => null },
        ...plans,
      }),
    );
    const src = { meta, episode, url: "u", imdbId: "tt9", imdbIdVerified: verified };
    player.render({ src, settings: DEFAULT, isHost: true, openPicker() {} }).goToEpisode(next);
    await flushPromises();
    const panel = view("src/components/player/episode-panel/index.tsx", "EpisodePanel", {
      "@/lib/view": { usePlayerNavigation: () => ({}) },
      "@/lib/queue": { useQueue: () => [] },
      "@/lib/download/downloads-store": { downloadsSnapshot: () => [] },
      "./queue-mode": { episodePanelQueueMode: () => ({}) },
      "./use-anime-entries": { useAnimeEntryBrowser: () => ({ entries: [] }) },
      "./use-season-browser": {
        useSeasonBrowser: () => ({
          seasons: [1],
          season: 1,
          episodes: [next, { ...next, imdbId: "tt5" }],
          imdbRatings: new Map(),
          absoluteFor: () => null,
        }),
      },
      "./episode-row": { EpisodeRow: "EpisodeRow" },
      ...plans,
    });
    const current = { currentImdbId: "tt9", currentImdbIdVerified: verified };
    const props = { open: true, onClose() {}, meta, currentEpisode: episode, ...current };
    for (const row of findAll(panel.render(props), "EpisodeRow")) {
      row.props.onPlay();
      await flushPromises();
    }
    return asked;
  };
  assert.deepEqual(await under(false), [undefined, undefined, "tt5"]);
  for (const known of [true, undefined])
    assert.deepEqual(await under(known), ["tt9", "tt9", "tt5"]);
});

test("the next local episode is looked up by name when the IMDb id is a guess", async () => {
  const lookedUp = async (imdbIdVerified: boolean | undefined) => {
    const shows: unknown[] = [];
    const h = hookHarness(
      "src/views/player/hooks/use-episode-navigation.ts",
      "useEpisodeNavigation",
      quietImports({
        "@/lib/player/local-url": { isLocalUrl: () => true },
        "@/lib/local-library": {
          localShowEpisodes: (show: unknown) => (shows.push(show), []),
        },
        "@/lib/series-episodes": {
          fetchAdjacentEpisodes: async () => ({ prev: null, next: null }),
        },
      }),
    );
    const src = { meta, episode, url: "C:\\tv\\1.mkv", imdbId: "tt9", imdbIdVerified };
    h.render({ src, settings: DEFAULT, isHost: true });
    await flushPromises();
    return shows;
  };
  assert.deepEqual(await lookedUp(false), [{ imdbId: null, title: "Show" }]);
  for (const known of [true, undefined])
    assert.deepEqual(await lookedUp(known), [{ imdbId: "tt9", title: "Show" }]);
});

test("a home-server copy that is continued keeps its IMDb id marked as a guess", async () => {
  const src = {
    meta,
    episode,
    imdbId: "tt9",
    imdbIdVerified: false,
    homeServer: { connectionId: "c", itemId: "i", versionId: "v" },
  };
  const h = hookHarness(
    "src/hooks/use-last-playback-continuation.ts",
    "useLastPlaybackContinuation",
    quietImports({
      "@/lib/view": { useView: () => ({}) },
      "@/lib/profiles": { useProfiles: () => ({}) },
      "@/lib/auth": { useAuth: () => ({}) },
      "@/lib/player/continue-playback": {
        continueActualPlayback: (
          selected: unknown,
          _options: unknown,
          { prepareServer }: { prepareServer: (src: unknown, at: number) => Promise<Opened> },
        ) => prepareServer(selected, 5000),
      },
      "@/lib/media-server/connections": { mediaServerConnections: () => [{ id: "c" }] },
      "@/lib/media-server/index-store": {
        mediaServerItems: async () => [{ id: "i", versions: [{ id: "v" }] }],
      },
      "@/lib/media-server/playback": { createMediaServerPlayerSrc: async (args: Opened) => args },
    }),
  );
  assert.deepEqual(marks([await h.render().continuePlayback(src)]), [["tt9", false]]);
});
