import assert from "node:assert/strict";
import test from "node:test";
import { emptySnapshot } from "../src/lib/player/bridge.ts";
import { hookHarness, flushPromises } from "./helpers/hook-harness.ts";

function switcherHarness() {
  const resolved: any[] = [];
  const saved: any[][] = [];
  const resumeReads: any[][] = [];
  const loads: any[] = [];
  const bridge = {
    load: async (args: any) => {
      loads.push(args);
    },
    play: async () => {},
  };
  const debrids: any[] = [];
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
      "@/lib/resume": {
        readResumeMs: (...args: any[]) => {
          resumeReads.push(args);
          return 0;
        },
      },
      "@/lib/dead-streams": { SHORT_PLAYBACK_SEC: 180 },
      "@/lib/playback-history": {
        savePlayback: (...args: any[]) => saved.push(args),
      },
      "@/lib/streams/resolve": {
        resolveStream: async (...args: any[]) => {
          resolved.push(args[5]);
          return { ok: true, via: "debrid", data: { url: "https://cdn.test/next.mkv" } };
        },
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
    { window: { setTimeout: () => 0, clearTimeout() {} } },
  );
  const params = (season: number, episode: number) => ({
    bridgeRef: { current: bridge },
    src: {
      url: `https://media.test/s${season}e${episode}.mkv`,
      meta: { id: "tt100", type: "series", name: "Show" },
      episode: { season, episode },
      subtitles: [],
    },
    snap: { ...emptySnapshot, status: "playing" },
    debrids,
  });
  return { harness, params, resolved, saved, resumeReads, loads };
}

test("a stream switch after an in-place episode change resolves and saves the current episode", async () => {
  const h = switcherHarness();
  h.harness.render(h.params(1, 1));
  const api = h.harness.render(h.params(1, 2));
  await api.onSwitchStream({ addonId: "addon", infoHash: "abc", title: "Show S01E02" });
  assert.equal(h.loads.length, 1);
  assert.deepEqual(h.resolved.at(-1), { season: 1, episode: 2 });
  assert.deepEqual(h.resumeReads.at(-1)?.slice(1), [1, 2]);
  assert.deepEqual(h.saved.at(-1)?.slice(2), [1, 2]);
});

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function overlappingHarness(failHash?: string) {
  const loads: Array<{ args: any; job: ReturnType<typeof deferred> }> = [];
  const saved: any[][] = [];
  const bridge = {
    load: (args: any) => {
      const job = deferred();
      loads.push({ args, job });
      return job.promise;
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
      "@/lib/playback-history": {
        savePlayback: (...args: any[]) => saved.push(args),
      },
      "@/lib/streams/resolve": {
        resolveStream: async (stream: any) =>
          stream.infoHash === failHash
            ? { ok: false, code: "not-cached", tried: [] }
            : {
                ok: true,
                via: "debrid",
                data: { url: `https://cdn.test/${stream.infoHash}.mkv` },
              },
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
    { window: { setTimeout: () => 0, clearTimeout() {} } },
  );
  const loadStateRef = { current: { token: 0, switching: false, committed: false } };
  const params = {
    bridgeRef: { current: bridge },
    src: {
      url: "https://media.test/show.mkv",
      meta: { id: "tt100", type: "series", name: "Show" },
      episode: { season: 1, episode: 1 },
      subtitles: [],
    },
    snap: { ...emptySnapshot, status: "playing" },
    debrids: [],
    loadStateRef,
  };
  return { harness, params, loads, saved, loadStateRef };
}

test("a newer switch wins and its load is the last one issued", async () => {
  const h = overlappingHarness();
  h.harness.render(h.params);
  const api = h.harness.render(h.params);
  const first = api.onSwitchStream({ addonId: "addon", infoHash: "aaa", title: "A" });
  await flushPromises();
  assert.equal(h.loads.length, 1);
  const second = api.onSwitchStream({ addonId: "addon", infoHash: "bbb", title: "B" });
  await flushPromises();
  assert.equal(h.loads.length, 1, "the newer load waits for the one in flight");
  h.loads[0].job.resolve();
  await first;
  await flushPromises();
  assert.equal(h.loads.length, 2, "the newer switch loads after the superseded one");
  h.loads[1].job.resolve();
  await second;
  assert.equal(h.saved.length, 1, "only the newer switch publishes");
  assert.equal(h.saved[0][1].url, "https://cdn.test/bbb.mkv");
  assert.equal(
    h.loads.at(-1)?.args.url,
    "https://cdn.test/bbb.mkv",
    "the bridge's final load is the newer source",
  );
  assert.equal(h.loadStateRef.current.switching, false);
});

test("a failed newer switch lets the source already loading commit", async () => {
  const h = overlappingHarness("bbb");
  h.harness.render(h.params);
  const api = h.harness.render(h.params);
  const first = api.onSwitchStream({ addonId: "addon", infoHash: "aaa", title: "A" });
  await flushPromises();
  assert.equal(h.loads.length, 1);
  assert.equal(h.loadStateRef.current.switching, true);
  const second = api.onSwitchStream({ addonId: "addon", infoHash: "bbb", title: "B" });
  await second;
  assert.equal(h.loads.length, 1, "the newer switch failed before taking ownership");
  h.loads[0].job.resolve();
  await first;
  assert.equal(h.saved.length, 1, "the source already loading still commits");
  assert.equal(h.saved[0][1].url, "https://cdn.test/aaa.mkv");
  assert.equal(h.loadStateRef.current.switching, false);
  assert.equal(h.loadStateRef.current.committed, true);
});

test("a committed switch resets when the item or episode changes", async () => {
  const h = overlappingHarness();
  h.harness.render(h.params);
  const api = h.harness.render(h.params);
  const switched = api.onSwitchStream({ addonId: "addon", infoHash: "aaa", title: "A" });
  await flushPromises();
  h.loads[0].job.resolve();
  await switched;
  assert.equal(h.loadStateRef.current.committed, true);
  h.harness.render({
    ...h.params,
    src: {
      ...h.params.src,
      url: "https://media.test/s1e2.mkv",
      episode: { season: 1, episode: 2 },
    },
  });
  assert.equal(h.loadStateRef.current.committed, false);
  assert.equal(h.loadStateRef.current.switching, false);
});
