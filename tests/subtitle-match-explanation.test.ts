// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { rankByRelease } from "../src/components/player/subtitle-menu/best-match.ts";
import type { TrackInfo } from "../src/lib/player/bridge.ts";
import { subtitleSearchMatchDetails } from "../src/lib/subtitles/match-explanation.ts";

test("manual search details keep provider and local release evidence separate", () => {
  const details = subtitleSearchMatchDetails(
    {
      id: "subdl:42",
      url: "https://example.test/subtitle.srt",
      lang: "en",
      source: "subdl",
      release: "Show.S02E05.1080p.WEB-DL-GROUP",
      providerMatch: {
        confidence: "high",
        score: 0.91,
        reasons: ["SubDL matched its release filename"],
      },
    },
    {
      release: "Show.S02E05.1080p.WEB-DL-GROUP.mkv",
      season: 2,
      episode: 5,
    },
  );

  assert.deepEqual(details.providerReasons, ["SubDL matched its release filename"]);
  assert.ok(details.localReasons.length > 0);
  assert.ok(details.reasons.some((reason) => reason.startsWith("Provider:")));
  assert.ok(details.reasons.some((reason) => reason.startsWith("Local:")));
  assert.ok(details.compatibilityPercent > 0);
  assert.equal(details.reasons.at(-1), "Timing: not tested");
});

test("an exact file match is explained without knowing the release", () => {
  const details = subtitleSearchMatchDetails(
    {
      id: "a",
      url: "https://example.test/a.srt",
      lang: "en",
      source: "addon",
      hash: "moviehash",
    },
    undefined,
  );
  assert.deepEqual(details.localReasons, ["exact file match"]);
  assert.equal(details.compatibilityPercent, 100);
});

test("a title that is also a tag is taken out of each name of a track", () => {
  const release = "Uncut.2024.1080p.WEB-DL-GROUP";
  const track = {
    id: "1",
    label: "Uncut",
    title: release,
    externalFilename: `${release}.srt`,
    kind: "subtitle",
    external: true,
  } as TrackInfo;
  const [verdict] = rankByRelease([track], { title: "Uncut", release });
  assert.doesNotMatch(verdict.reasons.join(), /uncut/i);
});
