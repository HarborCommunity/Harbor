import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import type { Addon } from "../src/lib/addons.ts";
import * as cinemeta from "../src/lib/cinemeta.ts";
import type { Meta } from "../src/lib/cinemeta.ts";
import * as standIns from "../src/lib/streams/stand-ins.ts";
import * as titleLookup from "../src/lib/streams/title-imdb-lookup.ts";
import { hookHarness } from "./helpers/hook-harness.ts";

const imdbStreams = {
  manifest: { id: "a", name: "A", resources: ["stream"], types: ["series"], idPrefixes: ["tt"] },
  transportUrl: "https://a.example/manifest.json",
} as unknown as Addon;
const ownStreams = {
  manifest: { id: "mx", name: "MX", resources: ["stream"], types: ["series"], idPrefixes: ["mx:"] },
  transportUrl: "https://mx.example/manifest.json",
} as unknown as Addon;

const show: Meta = {
  id: "mx:507:show",
  type: "series",
  name: "Show",
  releaseInfo: "2022",
  addonOrigin: { id: "mx", name: "MX" },
};
const episode = { season: 1, episode: 3 };
const stream = (url: string, score: number, imdbByTitle?: boolean) => ({
  url,
  score,
  imdbByTitle,
  addonName: "A",
  resolution: "1080p",
  source: "Other",
  cached: { rd: true },
  inLibrary: {},
});

/** What the scheduled download asks for and takes, with a name lookup that answers `found`. */
async function download(
  meta: Meta,
  over: { imdbId?: string; addons?: Addon[]; streams?: object[]; found?: string | null } = {},
) {
  const lookups: unknown[][] = [];
  const asked: Record<string, unknown> = {};
  const h = hookHarness("src/lib/auto-download/resolve.ts", "resolveBestDownload", {
    "@/lib/cinemeta": cinemeta,
    "@/lib/streams/selection": { selectionContextForMetaType: () => undefined },
    "@/lib/streams/anime-identity": {
      buildStreamIdsWithIdentity: async (id: string, _episode: unknown, imdbId: string | null) =>
        [id, imdbId].filter(Boolean),
    },
    "@/lib/streams/episode-pipeline-input": {
      buildEpisodePipelineInput: (input: object) => Object.assign(asked, input),
    },
    "@/lib/streams/pipeline": {
      runPipeline: async () => ({ picker: { all: over.streams ?? [stream("found", 1, true)] } }),
    },
    "@/lib/streams/resolve": {
      resolveStream: async (s: { url: string }) => ({ ok: true, data: { url: s.url } }),
    },
    "@/lib/streams/stand-ins": standIns,
    "@/lib/streams/title-imdb-lookup": {
      ...titleLookup,
      findImdbByTitle: async (...args: unknown[]) => {
        lookups.push(args);
        return over.found === undefined ? "tt9" : over.found;
      },
    },
    "./context": { readSettings: () => ({}) },
  });
  const hit = await h.render(meta, episode, {
    allowP2p: false,
    maxHeight: null,
    imdbId: over.imdbId ?? null,
    debrids: [{ slug: "rd" }],
    addons: over.addons ?? [imdbStreams],
    signal: new AbortController().signal,
  });
  const { imdbId, imdbIdVerified, streamIds } = asked;
  return { lookups, asked: [imdbId, imdbIdVerified, streamIds], took: hit?.url ?? null };
}

test("a scheduled download finds an addon's title by its name as the source list does", async () => {
  const { lookups, asked, took } = await download(show);
  assert.deepEqual(lookups, [["series", "Show", "2022"]]);
  assert.deepEqual(asked, ["tt9", false, [show.id, "tt9"]]);
  assert.equal(took, "found");
});

test("a scheduled download takes the IMDb id that the addon names", async () => {
  const { lookups, asked } = await download({ ...show, imdb_id: "tt5" });
  assert.deepEqual([lookups, asked], [[], ["tt5", true, [show.id, "tt5"]]]);
});

test("a scheduled download looks up no title whose IMDb id or own streams are known", async () => {
  const known = await download({ ...show, id: "tmdb:tv:7" }, { imdbId: "tt7" });
  assert.deepEqual([known.lookups, known.asked], [[], ["tt7", true, ["tmdb:tv:7", "tt7"]]]);
  const imdb = await download({ ...show, id: "tt3" });
  assert.deepEqual([imdb.lookups, imdb.asked.slice(0, 2)], [[], ["tt3", true]]);
  const own = await download(show, { addons: [imdbStreams, ownStreams] });
  assert.deepEqual([own.lookups, own.asked], [[], [null, false, [show.id]]]);
  const named = await download({ ...show, imdb_id: "tt5" }, { addons: [ownStreams] });
  assert.equal(named.asked[0], null);
});

test("a scheduled download prefers the title's own streams and takes none known by name alone", async () => {
  const streams = [stream("found", 9, true), stream("own", 1)];
  assert.equal((await download(show, { streams })).took, "own");
  const undated = { ...show, releaseInfo: undefined };
  assert.equal((await download(undated)).took, null);
  assert.equal((await download(undated, { streams })).took, "own");
  assert.equal((await download({ ...undated, imdb_id: "tt5" })).took, "found");
});
