// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import {
  compareSubtitleMatch,
  rankSubtitleCandidates,
  streamMatchDetail,
} from "../src/lib/subtitles/candidate-ranking.ts";
import { subtitleSourceQueryKey } from "../src/lib/subtitles/autosync/sub-source-contract.ts";
import { deduplicateAndRankSubtitleResults } from "../src/lib/subtitles/search.ts";
import type { StreamHints } from "../src/lib/subtitles/stream-hints.ts";
import type { SubResult } from "../src/lib/subtitles/types.ts";

function candidate(id: string, overrides: Partial<SubResult> = {}): SubResult {
  return {
    id,
    url: `https://example.test/${id}.srt`,
    lang: "en",
    source: "subdl",
    release: "Show.S01E02.1080p.WEB-DL-GROUP",
    ...overrides,
  };
}

const hints = {
  release: "Show.S01E02.1080p.WEB-DL-GROUP",
  source: "WEB-DL",
  resolution: "1080p",
  season: 1,
  episode: 2,
};

test("global auto-ranking keeps verified movie hash ahead of provider filename evidence", () => {
  const providerFilename = candidate("provider", {
    providerMatch: {
      score: 1,
      confidence: "exact",
      matchedBy: ["filename"],
      reasons: ["provider filename match"],
    },
    downloads: 100000,
  });
  const movieHash = candidate("hash", {
    lang: "ar",
    hash: "moviehash",
    providerMatch: { confidence: "low", score: 0.1 },
  });

  assert.deepEqual(
    rankSubtitleCandidates([providerFilename, movieHash], ["en", "ar"], hints).map(
      (item) => item.id,
    ),
    ["hash", "provider"],
  );
});

test("global auto-ranking applies preferred language before provider confidence", () => {
  const preferred = candidate("preferred", {
    providerMatch: { confidence: "low", score: 0.2 },
  });
  const providerExact = candidate("provider-exact", {
    lang: "ar",
    providerMatch: { confidence: "exact", score: 1, matchedBy: ["filename"] },
  });

  assert.deepEqual(
    rankSubtitleCandidates([providerExact, preferred], ["en", "ar"], hints).map((item) => item.id),
    ["preferred", "provider-exact"],
  );
});

test("preferred language stays ahead of a lower-priority naturally aligned track", () => {
  const preferred = candidate("arabic-fixed", { lang: "ar", timingStatus: "fixed-offset" });
  const aligned = candidate("english-aligned", { lang: "en", timingStatus: "aligned" });

  assert.deepEqual(
    rankSubtitleCandidates([aligned, preferred], ["ar", "en"], hints).map((item) => item.id),
    ["arabic-fixed", "english-aligned"],
  );
});

test("local exact release evidence outranks weak provider confidence", () => {
  const localExact = candidate("local-exact");
  const providerMedium = candidate("provider-medium", {
    release: "Unrelated.Release.720p",
    providerMatch: { confidence: "medium", score: 0.9, reasons: ["provider title match"] },
  });

  assert.deepEqual(
    rankSubtitleCandidates([providerMedium, localExact], ["en"], hints).map((item) => item.id),
    ["local-exact", "provider-medium"],
  );
});

test("global auto-ranking rejects explicit wrong episodes and forced or foreign-only tracks", () => {
  const valid = candidate("valid");
  const wrongEpisode = candidate("wrong", { episode: 3 });
  const forced = candidate("forced", { forced: true });
  const foreignOnly = candidate("foreign", { foreignOnly: true });

  assert.deepEqual(
    rankSubtitleCandidates([wrongEpisode, forced, foreignOnly, valid], ["en"], hints).map(
      (item) => item.id,
    ),
    ["valid"],
  );
});

test("global auto-ranking has a stable final key independent of input completion order", () => {
  const a = candidate("a");
  const b = candidate("b");
  const forward = rankSubtitleCandidates([a, b], ["en"], hints).map((item) => item.id);
  const reverse = rankSubtitleCandidates([b, a], ["en"], hints).map((item) => item.id);

  assert.deepEqual(forward, ["a", "b"]);
  assert.deepEqual(reverse, forward);
});

test("provider cache identity changes with release filename, byte size, and API version", () => {
  const base = {
    imdbId: "tt1234567",
    type: "series" as const,
    season: 1,
    episode: 2,
    langs: ["ar", "en"],
    videoHash: "hash",
    videoSize: 123,
    filename: "Show.S01E02.1080p.WEB-DL-GROUP.mkv",
  };
  const key = subtitleSourceQueryKey(base, "subdl-v1");

  assert.notEqual(
    key,
    subtitleSourceQueryKey({ ...base, filename: "Show.S01E02.1080p.BluRay-GROUP.mkv" }, "subdl-v1"),
  );
  assert.notEqual(key, subtitleSourceQueryKey({ ...base, videoSize: 124 }, "subdl-v1"));
  assert.notEqual(key, subtitleSourceQueryKey(base, "subdl-v2"));
  assert.equal(
    key,
    subtitleSourceQueryKey({ ...base, langs: ["en", "ar"] }, "subdl-v1"),
    "language ordering must not fragment the same cache entry",
  );
});

test("duplicate merging is deterministic under reversed provider completion", async () => {
  const rich = candidate("rich", {
    url: "https://example.test/shared.srt",
    title: "Shared",
    hash: "moviehash",
    author: "trusted-uploader",
    downloadAuth: { kind: "subsource-api-key", credentialId: "opaque-handle" },
    providerMatch: {
      confidence: "exact",
      score: 1,
      matchedBy: ["hash"],
      reasons: ["exact provider hash"],
    },
  });
  const plain = candidate("plain", {
    source: "addon",
    url: rich.url,
    title: rich.title,
    providerMatch: {
      confidence: "low",
      matchedBy: ["title"],
      reasons: ["title only"],
    },
  });
  const completeIn = async (first: SubResult, second: SubResult) => {
    const completed: SubResult[] = [];
    await Promise.all([
      Promise.resolve().then(() => completed.push(first)),
      Promise.resolve().then(() => completed.push(second)),
    ]);
    return deduplicateAndRankSubtitleResults(completed, ["en"], hints);
  };

  const forward = await completeIn(rich, plain);
  const reverse = await completeIn(plain, rich);
  assert.deepEqual(reverse, forward);
  assert.equal(forward.length, 1);
  assert.equal(forward[0].id, "rich");
  assert.equal(forward[0].downloadAuth?.credentialId, "opaque-handle");
  assert.deepEqual(forward[0].providerMatch?.matchedBy, ["hash", "title"]);
  assert.deepEqual(forward[0].providerMatch?.reasons, ["exact provider hash", "title only"]);
});

test("equal subtitles stand in the order of their numbers", () => {
  const numbered = [1, 10, 11, 2].map((n) =>
    candidate(`n${n}`, { title: `OpenSubtitles V3 #${n}` }),
  );
  assert.deepEqual(
    numbered.sort((a, b) => compareSubtitleMatch(a, b, hints)).map((entry) => entry.id),
    ["n1", "n2", "n10", "n11"],
  );
});

test("every row of the playing release stands above the other releases of its language", () => {
  const other = "Show.S01E02.1080p.BluRay-OTHER";
  const rows = ["en", "el"].flatMap((lang) => [
    candidate(`${lang}-other`, { lang, source: "addon", release: other, downloads: 900 }),
    candidate(`${lang}-other2`, { lang, source: "addon", release: other, downloads: 800 }),
    candidate(`${lang}-yours`, { lang, downloads: 2 }),
    candidate(`${lang}-yours2`, { lang, downloads: 1 }),
  ]);
  assert.deepEqual(
    deduplicateAndRankSubtitleResults(rows, ["en", "el"], hints).map((r) => r.id),
    ["en", "el"].flatMap((l) => [`${l}-yours`, `${l}-yours2`, `${l}-other`, `${l}-other2`]),
  );
});

test("sources take turns among rows that fit the file equally well", () => {
  const rows = ["a1", "a2", "b1", "b2"].map((id, i) =>
    candidate(id, { source: id.startsWith("a") ? "addon" : "subdl", downloads: 9 - i }),
  );
  assert.deepEqual(
    deduplicateAndRankSubtitleResults(rows, ["en"], hints).map((r) => r.id),
    ["a1", "b1", "a2", "b2"],
  );
});

test("a file whose name says nothing is ranked by what its stream says", () => {
  const rows = [
    candidate("popular", { release: "Show.S01E02.1080p.BluRay-OTHER", downloads: 900 }),
    candidate("yours", { downloads: 1 }),
  ];
  const plain = { ...hints, release: "Show (2024).mkv" };
  assert.deepEqual(
    deduplicateAndRankSubtitleResults(rows, ["en"], plain).map((r) => r.id),
    ["yours", "popular"],
  );
});

test("no source's turn puts another release between the rows of yours", () => {
  const rows = [
    ...["1", "2", "3"].map((n) => candidate(`mine${n}`, { source: "addon" })),
    ...["1", "2"].map((n) =>
      candidate(`other${n}`, {
        source: "subdl",
        release: "Show.S01E02.720p.WEB-DL-NTB",
        downloads: 900,
      }),
    ),
  ];
  assert.deepEqual(
    deduplicateAndRankSubtitleResults(rows, ["en"], hints).map((r) => r.id),
    ["mine1", "mine2", "mine3", "other1", "other2"],
  );
});

test("a subtitle for the hearing impaired stands below one that fits as well", () => {
  const rows = [
    candidate("sdh", { hearingImpaired: true, downloads: 900 }),
    candidate("plain", { downloads: 1 }),
  ];
  assert.deepEqual(
    deduplicateAndRankSubtitleResults(rows, ["en"], hints).map((r) => r.id),
    ["plain", "sdh"],
  );
});

const orderOf = (rows: SubResult[], stream: StreamHints = hints) =>
  deduplicateAndRankSubtitleResults(rows, ["en", "el"], stream).map((r) => r.id);

test("the best row stays first and the other sources follow in their fixed order", () => {
  const rows = [
    candidate("best", { source: "jimaku", downloads: 900 }),
    candidate("jimaku", { source: "jimaku", downloads: 800 }),
    candidate("subdl", { source: "subdl", downloads: 700 }),
    candidate("addon", { source: "addon", downloads: 1 }),
  ];
  assert.deepEqual(orderOf(rows), ["best", "addon", "subdl", "jimaku"]);
});

test("languages never mix while the sources take turns", () => {
  const rows = [
    candidate("en1", { source: "addon", downloads: 9 }),
    candidate("en2", { source: "addon", downloads: 8 }),
    candidate("el1", { source: "subdl", lang: "el", downloads: 900 }),
  ];
  assert.deepEqual(orderOf(rows), ["en1", "en2", "el1"]);
});

test("your release stands first even when its row does not name the source", () => {
  const rows = [
    candidate("other", { release: "Show.S01E02.1080p.WEB-DL-NTB", downloads: 900 }),
    candidate("yours", { release: "Show.S01E02.FLUX", downloads: 1 }),
  ];
  const release = "Show.S01E02.1080p.WEB-DL-FLUX";
  assert.deepEqual(orderOf(rows, { ...hints, release }), ["yours", "other"]);
});

test("a title that is also a tag is taken out of each text of a row", () => {
  const film = { title: "Uncut", release: "Uncut.2024.1080p.WEB-DL-GROUP" };
  const row = candidate("own", { release: "Uncut.2024.1080p.WEB-DL-GROUP", title: "Uncut" });
  assert.doesNotMatch(streamMatchDetail(row, film).reasons.join(), /uncut/i);
  const cut = { ...row, release: "Uncut.2024.UNCUT.1080p.WEB-DL-GROUP" };
  assert.match(
    streamMatchDetail(cut, film).reasons.join(),
    /uncut/i,
    "the tag itself still counts",
  );
});

test("automatic loading takes a row that counts through all seasons too", () => {
  const release = "Show.1080p.WEB-DL-GROUP";
  const stream = { ...hints, release, season: 2, episode: 5, absoluteEpisode: 30 };
  const rows = [30, 31, 5].map((episode) =>
    candidate(`e${episode}`, { release, season: 2, episode }),
  );
  assert.deepEqual(
    rankSubtitleCandidates(rows, ["en"], stream).map((r) => r.id),
    ["e5", "e30"],
  );
});

test("a row with the file's hash is an exact match even when nothing is known about the file", () => {
  const match = streamMatchDetail(candidate("hash", { hash: "moviehash" }), undefined);
  assert.deepEqual([match.confidence, match.exactHash], ["exact", true]);
});

test("a row for another episode stands below one that says little about itself", () => {
  const rows = [
    candidate("wrong", { release: "Show.S01E03.1080p.WEB-DL-NTB", downloads: 900 }),
    candidate("plain", { release: "Show", downloads: 1 }),
  ];
  assert.deepEqual(orderOf(rows), ["plain", "wrong"]);
});

test("two names without a release group are not the same release", () => {
  const row = candidate("row", { release: "Show.S01E02.720p" });
  const match = streamMatchDetail(row, { release: "Show.S01E02.1080p.WEB-DL" });
  assert.deepEqual([match.confidence, match.sourceRank], ["low", 1]);
});

test("the file's own source counts more than its group on a source that is only close", () => {
  const rows = [
    candidate("close", { release: "Show.S01E02.1080p.WEBRip-FLUX", downloads: 900 }),
    candidate("same", { release: "Show.S01E02.1080p.WEB-DL-NTB", downloads: 1 }),
  ];
  const release = "Show.S01E02.1080p.WEB-DL-FLUX";
  assert.deepEqual(orderOf(rows, { ...hints, release }), ["same", "close"]);
});
