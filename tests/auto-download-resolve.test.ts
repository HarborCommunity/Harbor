import assert from "node:assert/strict";
import test from "node:test";
import { loadSource } from "./helpers/load-source.ts";

const stream = (infoHash: string, score: number, cached: boolean) => ({
  infoHash,
  fileIdx: 1,
  score,
  resolution: "1080p",
  source: "Other",
  addonName: "Fixture",
  cached: { rd: cached },
  inLibrary: {},
});

function resolver(all: object[]) {
  const { resolveBestDownload, sourceKey } = loadSource("src/lib/auto-download/resolve.ts", {
    "@/lib/streams/selection": { selectionContextForMetaType: () => null },
    "@/lib/streams/episode-pipeline-input": { buildEpisodePipelineInput: () => ({}) },
    "@/lib/streams/pipeline": { runPipeline: async () => ({ picker: { all } }) },
    "@/lib/streams/resolve": {
      resolveStream: async (pick: { infoHash: string }) => ({
        ok: true,
        data: { url: `https://example.test/${pick.infoHash}?token=${Math.random()}` },
      }),
    },
    "@/lib/streams/anime-identity": { buildStreamIdsWithIdentity: async () => ["tt1:1:1"] },
    "./context": { readSettings: () => ({}) },
  });
  const pick = async (options: object = {}) =>
    (
      await resolveBestDownload({ id: "tt1", type: "series", name: "Show" }, undefined, {
        allowP2p: true,
        maxHeight: null,
        imdbId: "tt1",
        debrids: [{ slug: "rd" }],
        addons: [],
        signal: new AbortController().signal,
        ...options,
      })
    )?.source;
  return { pick, sourceKey };
}

test("the source of a cut off download comes first, a failed one not at all", async () => {
  const { pick } = resolver([stream("AA", 9, true), stream("bb", 5, true), stream("cc", 7, false)]);
  assert.equal(await pick(), "aa:1");
  assert.equal(await pick({ first: "bb:1" }), "bb:1");
  assert.equal(await pick({ first: "cc:1" }), "cc:1", "also when others are cached");
  assert.equal(await pick({ first: "cc:1", allowP2p: false }), "aa:1");
  assert.equal(await pick({ first: "aa:1", skip: ["aa:1"] }), "bb:1");
  assert.equal(await pick({ skip: ["aa:1", "bb:1", "cc:1"] }), undefined);
});

test("a source is known by its file, because its link changes", () => {
  const { sourceKey } = resolver([]);
  const link = (url: string, hints?: object) => ({ addonId: "x", url, behaviorHints: hints });
  const named = { filename: "Show.S01E01.mkv", videoSize: 5 };
  assert.equal(sourceKey(link("https://a/1", named)), sourceKey(link("https://a/2", named)));
  assert.notEqual(
    sourceKey(link("https://a/1", named)),
    sourceKey(link("https://a/1", { ...named, videoSize: 6 })),
  );
  assert.equal(sourceKey(link("https://a/1", { ...named, filenameBuilt: true })), "https://a/1");
});
