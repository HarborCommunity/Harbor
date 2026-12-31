// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import type { Addon } from "../src/lib/addons.ts";
import { flushBridge, mpvBridgeHarness } from "./helpers/mpv-bridge-harness.ts";
import { runConsensus } from "../src/lib/subtitles/autosync/consensus.ts";
import { resolveSwapCues } from "../src/lib/subtitles/autosync/opensubtitles.ts";
import type { PipelineContext } from "../src/lib/subtitles/autosync/pipeline.ts";
import { wrongContentOutcome } from "../src/lib/subtitles/autosync/smart-layer.ts";
import { fetchSubtitlesIntoPlayer } from "../src/lib/subtitles/fetch-into-player.ts";
import { searchAddons } from "../src/lib/subtitles/providers/addons.ts";
import { prepareSubtitleForSave } from "../src/lib/subtitles/save-to-disk.ts";
import { streamSubtitles } from "../src/lib/streams/stream-subtitles.ts";
import {
  isHomeAddonSubtitleUrl,
  isLocalAddonSubtitleUrl,
  isSafeProviderSubtitleUrl,
} from "../src/lib/subtitles/provider-url.ts";
import { deduplicateAndRankSubtitleResults } from "../src/lib/subtitles/search.ts";
import { subtitleLoadMetadataOf } from "../src/lib/subtitles/provider-label.ts";
import { prepareSubtitle, type SubtitlePreparationInput } from "../src/lib/subtitles/prepare.ts";
import {
  rememberedChoiceFromLoad,
  rememberedFromChoice,
  rememberedSubtitleLoadMetadata,
  type RememberedSub,
} from "../src/lib/subtitles/subtitle-memory.ts";
import type { SubResult } from "../src/lib/subtitles/types.ts";

test("only same-origin subtitles of a user-installed local addon are locally trusted", () => {
  const localBase = "http://127.0.0.1:7000";
  assert.equal(isLocalAddonSubtitleUrl(`${localBase}/subtitles/a.srt`, localBase), true);
  assert.equal(
    isLocalAddonSubtitleUrl("http://localhost:7000/a.srt", "http://localhost:7000"),
    true,
  );
  assert.equal(
    isLocalAddonSubtitleUrl("http://192.168.1.5:7000/a.srt", "http://192.168.1.5:7000"),
    true,
  );
  assert.equal(isLocalAddonSubtitleUrl("http://10.0.0.5:7000/a.srt", "http://10.0.0.5:7000"), true);
  assert.equal(isLocalAddonSubtitleUrl("http://[::1]:7000/a.srt", "http://[::1]:7000"), true);
  // The loopback aliases are one host: an addon installed as one alias can serve
  // subtitles under another.
  assert.equal(
    isLocalAddonSubtitleUrl("http://127.0.0.1:7000/a.srt", "http://localhost:7000"),
    true,
  );
  assert.equal(isLocalAddonSubtitleUrl("http://[::1]:7000/a.srt", "http://127.0.0.1:7000"), true);

  // DNS names cannot be judged from their shape - `.local`/`.lan`/`.internal`
  // may resolve anywhere - so they never grant the local-network exemption.
  assert.equal(
    isLocalAddonSubtitleUrl("http://myaddon.local:7000/a.srt", "http://myaddon.local:7000"),
    false,
  );
  assert.equal(
    isLocalAddonSubtitleUrl("http://media.home.arpa:7000/a.srt", "http://media.home.arpa:7000"),
    false,
  );
  // Routable-but-reserved ranges are not the user's local network either.
  assert.equal(
    isLocalAddonSubtitleUrl("http://100.64.0.5:7000/a.srt", "http://100.64.0.5:7000"),
    false,
  );
  assert.equal(
    isLocalAddonSubtitleUrl("http://198.18.0.1:7000/a.srt", "http://198.18.0.1:7000"),
    false,
  );

  // The addon must itself be non-public: a public addon never gains local reach.
  assert.equal(
    isLocalAddonSubtitleUrl("http://127.0.0.1:7000/a.srt", "https://addon.example.com"),
    false,
  );
  assert.equal(
    isLocalAddonSubtitleUrl("https://addon.example.com/a.srt", "https://addon.example.com"),
    false,
  );
  // Same host, different origin (port or scheme) stays out of trust.
  assert.equal(isLocalAddonSubtitleUrl("http://127.0.0.1:7001/a.srt", localBase), false);
  assert.equal(isLocalAddonSubtitleUrl("https://127.0.0.1:7000/a.srt", localBase), false);
  // Credentials and non-HTTP schemes are rejected outright.
  assert.equal(isLocalAddonSubtitleUrl("http://user:pass@127.0.0.1:7000/a.srt", localBase), false);
  assert.equal(isLocalAddonSubtitleUrl("file:///tmp/a.srt", localBase), false);
  assert.equal(isLocalAddonSubtitleUrl("not a url", localBase), false);

  // The public-only helper is untouched: loopback stays provider-unsafe.
  assert.equal(isSafeProviderSubtitleUrl(`${localBase}/a.srt`), false);
});

test("locally trusted results survive ranking while unmarked local URLs are dropped", () => {
  const result = (id: string, url: string, extra: Partial<SubResult> = {}): SubResult => ({
    id,
    url,
    lang: "en",
    source: "addon",
    ...extra,
  });
  const ranked = deduplicateAndRankSubtitleResults(
    [
      result("local", "http://127.0.0.1:7000/a.srt", { localTrusted: true }),
      result("public", "https://cdn.example.com/a.srt"),
      result("unmarked", "http://127.0.0.1:7000/b.srt"),
      result("lan", "http://192.168.1.5:7000/c.srt"),
    ],
    ["en"],
  );
  assert.deepEqual(ranked.map((r) => r.id).sort(), ["local", "public"]);
});

test("local-addon subtitles map to non-provider metadata with local trust", () => {
  const local: SubResult = {
    id: "l",
    url: "http://127.0.0.1:7000/subtitles/a.srt",
    lang: "en",
    source: "addon",
    title: "Local addon",
    localTrusted: true,
  };
  const meta = subtitleLoadMetadataOf(local);
  assert.equal(meta.localTrusted, true);
  assert.equal(meta.providerDerived, false);

  const remote = subtitleLoadMetadataOf({ ...local, localTrusted: undefined });
  assert.equal(remote.localTrusted, undefined);
  assert.equal(remote.providerDerived, undefined);
});

test("remembered local-addon tracks keep their trust across restarts", () => {
  const meta = subtitleLoadMetadataOf({
    id: "l",
    url: "http://127.0.0.1:7000/subtitles/a.srt",
    lang: "en",
    source: "addon",
    localTrusted: true,
  });
  const remembered = {
    ...rememberedFromChoice(
      rememberedChoiceFromLoad("http://127.0.0.1:7000/subtitles/a.srt", "en", "Local", meta),
    ),
    updatedAt: 1,
  } satisfies RememberedSub;
  const restored = rememberedSubtitleLoadMetadata(remembered);
  assert.equal(restored.localTrusted, true);
  assert.equal(restored.providerDerived, false);
});

test("prepared subtitle downloads forward the local-network opt-in per track", async () => {
  const english = `1\n00:00:01,000 --> 00:00:02,500\nHello\n\n2\n00:00:04,000 --> 00:00:05,500\nWorld\n`;
  const calls: Array<boolean | undefined> = [];
  const fetchBytes = async (
    _url: string,
    _signal: AbortSignal,
    _timeout: number,
    _headers?: Record<string, string>,
    _maxBytes?: number,
    allowLocalNetwork?: boolean,
  ) => {
    calls.push(allowLocalNetwork);
    return new Response(english, { status: 200 });
  };
  const createPlayable = async (bytes: Uint8Array, format: string) => ({
    url: `memory:${format}:${bytes.length}`,
    cleanup: () => {},
  });

  await prepareSubtitle(
    { url: "http://127.0.0.1:7000/subtitles/a.srt", allowLocalNetwork: true },
    { fetchBytes, createPlayable },
  );
  await prepareSubtitle({ url: "https://cdn.example.com/a.srt" }, { fetchBytes, createPlayable });
  assert.deepEqual(calls, [true, false]);
});

test("the local-addon trust path is wired through every fetch choke point", () => {
  const read = (path: string) => readFileSync(path, "utf8");

  const addons = read("src/lib/subtitles/providers/addons.ts");
  assert.match(addons, /isLocalNetworkUrl\(base\) \? safeFetchLocal : fetch/);
  assert.match(addons, /isLocalAddonSubtitleUrl\(s\.url, addonBase\)/);
  assert.match(addons, /localTrusted \? \{ localTrusted: true \} : \{\}/);

  const fetchIntoPlayer = read("src/lib/subtitles/fetch-into-player.ts");
  assert.match(
    fetchIntoPlayer,
    /result\.localTrusted === true \|\| isSafeProviderSubtitleUrl\(result\.url\)/,
  );
  assert.match(fetchIntoPlayer, /allowLocalNetwork: result\.localTrusted === true/);
  assert.match(fetchIntoPlayer, /result\.localTrusted !== true/);

  const prepare = read("src/lib/subtitles/prepare.ts");
  assert.match(prepare, /input\.allowLocalNetwork === true/);

  const safeFetch = read("src/lib/safe-fetch.ts");
  assert.match(
    safeFetch,
    /tauriHarborFetch\(\s*target,\s*cleanInit,\s*"base64",\s*timeoutMs,\s*maxResponseBytes,\s*allowLocalNetwork,\s*allowImageChallenge,?\s*\)/,
  );

  const mpv = read("src/lib/player/mpv.ts");
  assert.match(mpv, /allowLocalNetwork: metadata\?\.localTrusted === true/);

  const bridge = read("src/lib/player/html5/bridge.ts");
  assert.match(bridge, /allowLocalNetwork: track\.metadata\?\.localTrusted === true/);

  const resolve = read("src/lib/streams/resolve.ts");
  assert.match(resolve, /streamSubtitles\(stream\)/);
  const streamSeeds = read("src/lib/streams/stream-subtitles.ts");
  assert.match(streamSeeds, /isLocalAddonSubtitleUrl\(s\.url, stream\.addonUrl\)/);
  assert.match(mpv, /allowLocalNetwork: subtitle\.trustedSource === true/);
  assert.match(bridge, /localTrusted: s\.trustedSource === true/);
});

const english = `1\n00:00:01,000 --> 00:00:02,500\nHello\n\n2\n00:00:04,000 --> 00:00:05,500\nWorld\n`;
const HOME_URL = "http://media.local:7000/a.srt";
const homeRow: SubResult = {
  id: "h",
  url: HOME_URL,
  lang: "en",
  source: "addon",
  homeNetwork: true,
};

test("only an addon under a home network name serves subtitles from that same address", () => {
  for (const base of [
    "http://nas:7000",
    "http://NAS:7000",
    "http://nas.:7000",
    "http://media.local:7000",
    "http://media.lan:7000",
    "https://media.internal",
    "http://media.home.arpa:7000",
    "http://media.home:7000",
    "http://media.localdomain:7000",
    "http://100.101.102.103:7000",
  ]) {
    assert.equal(isHomeAddonSubtitleUrl(`${base}/a.srt`, base), true, base);
    assert.equal(isLocalAddonSubtitleUrl(`${base}/a.srt`, base), false, "never this computer");
  }
  for (const [url, base] of [
    ["http://nas:7000/a.srt", "https://addon.example.com"],
    ["http://nas.example.com/a.srt", "http://nas.example.com"],
    ["http://router/a.srt", "http://nas"],
    ["http://nas:80/a.srt", "http://nas:7000"],
    ["https://nas:7000/a.srt", "http://nas:7000"],
    ["http://me:secret@nas:7000/a.srt", "http://nas:7000"],
    ["http://127.0.0.1:7000/a.srt", "http://nas:7000"],
    ["http://127.0.0.1:7000/a.srt", "http://127.0.0.1:7000"],
    ["http://169.254.1.1:7000/a.srt", "http://169.254.1.1:7000"],
    ["http://192.168.1.20:7000/a.srt", "http://192.168.1.20:7000"],
    ["http://[fe80::1]:7000/a.srt", "http://[fe80::1]:7000"],
    ["blob:http://nas:7000/x", "http://nas:7000"],
    ["http://localhost:7000/a.srt", "http://localhost:7000"],
    ["file:///nas/a.srt", "http://nas:7000"],
    ["not a url", "http://nas:7000"],
  ])
    assert.equal(isHomeAddonSubtitleUrl(url, base), false, `${url} from ${base}`);
});

const addonAt = (base: string): Addon => ({
  transportUrl: `${base}/manifest.json`,
  manifest: { id: "home", name: "Home", resources: ["subtitles"], types: ["movie"] },
});

async function rowsFrom(base: string, url: unknown) {
  const previous = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ subtitles: [{ id: "1", url, lang: "eng" }] });
  try {
    return await searchAddons([addonAt(base)], { imdbId: "tt100", langs: ["en"] }, 5_000);
  } finally {
    globalThis.fetch = previous;
  }
}

test("a home addon's rows are marked and stay in the list", async () => {
  const [row] = await rowsFrom("http://media.local:7000", HOME_URL);
  assert.equal(row.homeNetwork, true);
  assert.equal(row.localTrusted, undefined);
  assert.equal(deduplicateAndRankSubtitleResults([row], ["en"]).length, 1);
  assert.deepEqual(await rowsFrom("https://addon.example.com", HOME_URL), []);
  assert.deepEqual(await rowsFrom("https://addon.example.com", "http://nas:7000/a.srt"), []);
  assert.deepEqual(await rowsFrom("http://nas:7000", "http://router/a.srt"), []);
  const [short] = await rowsFrom("http://nas:7000", "http://nas:7000/a.srt");
  assert.equal(short.homeNetwork, true);
  assert.deepEqual(await rowsFrom("http://nas:7000", ["http://nas:7000/a.srt"]), [], "no address");
  const unmarked = { ...homeRow, homeNetwork: undefined };
  assert.deepEqual(deduplicateAndRankSubtitleResults([unmarked], ["en"]), []);
});

test("a home addon's subtitle loads without the public limit and never from this computer", async () => {
  const inputs: SubtitlePreparationInput[] = [];
  await fetchSubtitlesIntoPlayer(
    {
      bridge: { addSubtitle: async () => true } as never,
      src: {
        url: "https://media.test/a.mkv",
        meta: { id: "tt1", type: "movie", name: "A" },
      } as never,
      settings: { subProvidersEnabled: {} } as never,
      addons: [],
      langs: ["en"],
      searchImdbId: "tt1",
      candidateIds: ["tt1"],
      durationSec: 120,
      isActive: () => true,
      shouldAutoSelect: () => true,
    },
    {
      search: async () => [homeRow],
      prepare: async (input: SubtitlePreparationInput) => {
        inputs.push(input);
        throw new Error("only the request matters here");
      },
    },
  );
  assert.deepEqual(
    inputs.map((input) => [input.url, input.requestHeaders, input.allowLocalNetwork]),
    [[HOME_URL, undefined, false]],
  );
});

test("a home addon's track keeps its permission in the player and across restarts", () => {
  const meta = subtitleLoadMetadataOf(homeRow);
  assert.equal(meta.providerDerived, false);
  assert.equal(meta.localTrusted, undefined);
  const choice = rememberedChoiceFromLoad(HOME_URL, "en", "Home", meta);
  const restored = rememberedSubtitleLoadMetadata({
    ...rememberedFromChoice(choice),
    updatedAt: 1,
  });
  assert.equal(restored.providerDerived, false);
  assert.equal(restored.localTrusted, undefined);
});

test("a home addon's subtitle can be saved and one without the mark cannot", async (t) => {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    asked.push(String(input));
    return new Response(english);
  });
  const saved = await prepareSubtitleForSave(HOME_URL, { providerDerived: false });
  saved.cleanup();
  assert.equal(saved.cues.length, 2);
  await assert.rejects(prepareSubtitleForSave(HOME_URL, {}));
  await assert.rejects(prepareSubtitleForSave(HOME_URL, { providerDerived: true }));
  assert.deepEqual(asked, [HOME_URL]);
});

test("a stream's own subtitles from a home addon are marked too", () => {
  const subtitles = [{ url: HOME_URL }, { url: "http://router.lan/a.srt" }] as never;
  const [own, other] = streamSubtitles({ subtitles, addonUrl: "http://media.local:7000/x" })!;
  assert.deepEqual([own.homeNetwork, own.trustedSource], [true, undefined]);
  assert.equal(other.homeNetwork, undefined);
});

test("every download of a home addon's subtitle leaves out the public limit", () => {
  const read = (path: string) => readFileSync(path, "utf8");
  for (const path of ["consensus.ts", "pivot-runtime.ts"])
    assert.match(
      read(`src/lib/subtitles/autosync/${path}`),
      /\.localTrusted !== true && \w+\.homeNetwork !== true/,
    );
  const mpv = read("src/lib/player/mpv.ts");
  assert.match(mpv, /if \(!home && subtitle\.trustedSource !== true && !isSafe/);
  assert.match(mpv, /subtitle\.trustedSource !== true && !home,/);
  const html5 = read("src/lib/player/html5/bridge.ts");
  assert.match(html5, /if \(!home && s\.trustedSource !== true && !isSafe/);
  assert.match(html5, /providerDerived: s\.trustedSource !== true && !home/);
  for (const path of ["subtitle-menu/variant-row.tsx", "more-menu.tsx"])
    assert.match(read(`src/components/player/${path}`), /providerDerived: \w+\??\.providerDerived/);
  for (const path of [
    "components/player/subtitle-menu/search-results.tsx",
    "views/play-picker/subtitle-select-step.tsx",
  ])
    assert.match(read(`src/${path}`), /providerDerived: result\.homeNetwork \? false : undefined/);
});

const film = (word: string) =>
  Array.from({ length: 40 }, (_, i) => ({
    start: i * 3,
    end: i * 3 + 2,
    text: `${word} line ${i} ${word}${i}`,
  }));
const srtOf = (word: string) =>
  film(word)
    .map(
      (cue, i) =>
        `${i + 1}\n00:0${Math.floor(cue.start / 60)}:${String(cue.start % 60).padStart(2, "0")},000 --> 00:0${Math.floor(cue.end / 60)}:${String(cue.end % 60).padStart(2, "0")},000\n${cue.text}\n`,
    )
    .join("\n");

for (const [base, reach] of [
  ["http://media.local:7000", { homeNetwork: true }],
  ["http://nas:7000", { homeNetwork: true }],
  ["http://192.168.1.20:7000", { localTrusted: true }],
] as const)
  test(`automatic sync loads the better subtitle it offers from ${base}`, async (t) => {
    const asked: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      asked.push(url);
      if (url.endsWith(".srt")) return new Response(srtOf("right"));
      if (url.startsWith(base))
        return Response.json({ subtitles: [{ id: "1", url: `${base}/a.srt`, lang: "eng" }] });
      if (url.includes("wyzie"))
        return Response.json([
          { id: "2", url: "https://subs.example.com/b.srt", language: "en", format: "srt" },
        ]);
      return new Response("", { status: 404 });
    });
    const wrong = film("wrong");
    const found = await runConsensus(
      {
        mediaUrl: "https://media.test/a.mkv",
        sourceKind: "http",
        durationSec: 120,
        cues: wrong.map((cue) => [cue.start, cue.end]),
        cueText: wrong.map((cue) => cue.text),
        languages: ["en"],
        meta: { imdbId: "tt100" },
      } as unknown as PipelineContext,
      { providers: { addons: true, wyzie: true }, wyzieApiKey: "key", addons: [addonAt(base)] },
    );
    assert.equal(found?.verdict, "wrong");
    assert.equal(found?.bestCandidate?.url, `${base}/a.srt`);
    const { subSwap } = wrongContentOutcome(found!, 0, [], []);
    assert.deepEqual(
      [subSwap?.homeNetwork, subSwap?.localTrusted],
      ["homeNetwork" in reach || undefined, "localTrusted" in reach || undefined],
    );
    asked.length = 0;
    const swap = await resolveSwapCues(subSwap!, { apiKey: "", userAgent: "Harbor-Test" });
    assert.equal(swap?.cues.length, 40);
    assert.deepEqual(asked, [`${base}/a.srt`]);
  });

test("a swap from anywhere else keeps the public limit", async (t) => {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    asked.push(String(input));
    return new Response(srtOf("right"));
  });
  const os = { apiKey: "", userAgent: "Harbor-Test" };
  assert.equal(await resolveSwapCues({ url: "http://media.local:7000/a.srt" }, os), null);
  assert.deepEqual(asked, []);
});

test("mpv remembers a public stream's own subtitle as limited to public addresses", () => {
  const mpv = readFileSync("src/lib/player/mpv.ts", "utf8");
  assert.match(mpv, /providerDerived: subtitle\.trustedSource !== true && !home,\n\s*prepared:/);
});

test("mpv loads a stream's own subtitles from a home addon and no other home address", async () => {
  const h = mpvBridgeHarness();
  const inputs: SubtitlePreparationInput[] = [];
  h.prepareWith(async (input) => {
    inputs.push(input);
    return { playableUrl: input.url, format: "srt", cues: [], cleanup() {} };
  });
  const publicUrl = "https://subs.example.com/b.srt";
  const load = h.bridge.load({
    url: "https://media.test/a.mkv",
    subtitles: [
      { url: HOME_URL, lang: "en", homeNetwork: true },
      { url: "http://media.local:7000/other.srt", lang: "en" },
      { url: publicUrl, lang: "en" },
    ],
  });
  await flushBridge();
  h.emitEvent({ event: "file-loaded" });
  h.emitEvent({ event: "playback-restart" });
  h.emit("demuxer-cache-duration", 600);
  await load;
  for (let i = 0; i < 5; i += 1) await flushBridge();
  const limited = { "X-Harbor-Public-Network-Only": "1" };
  assert.deepEqual(
    inputs.map((input) => [input.url, input.requestHeaders, input.allowLocalNetwork]),
    [
      [HOME_URL, undefined, false],
      [publicUrl, limited, false],
    ],
  );
});
