import assert from "node:assert/strict";
import test from "node:test";
import { fullSubtitleRow, groupBySource } from "../src/components/player/subtitle-menu/utils.ts";
import { subtitleFilename } from "../src/lib/subtitles/track-label.ts";
import { mpvBridgeHarness } from "./helpers/mpv-bridge-harness.ts";
import type { TrackInfo } from "../src/lib/player/bridge";

const track = (id: string, provider?: string) =>
  ({ id, provider, external: !!provider }) as unknown as TrackInfo;

test("mpv keeps the original subtitle filename separate from the temporary file", async () => {
  const h = mpvBridgeHarness();
  await h.bridge.load({ url: "fixture.mkv" });
  const path = "C:/cache/temp.srt";
  await h.bridge.addSubtitle(path, "en", "English", false, {
    provider: "SubDL",
    rawFilename: "archive/Example.en.ass",
    prepared: true,
  });
  h.emit("track-list", [{ type: "sub", id: 2, external: true, "external-filename": path }]);
  const [sub] = h.snapshot().subtitleTracks;
  assert.deepEqual(
    fullSubtitleRow(sub, false, true, (key) => key),
    {
      title: "Example.en.ass",
      detail: "SubDL · English",
    },
  );
});

test("the filename view avoids URLs, video names and temporary paths", () => {
  for (const raw of [
    "https://example.test/private/track.srt",
    "api/file?token=abc.srt",
    "movie.mkv",
    "blob:track.srt",
  ]) {
    assert.equal(subtitleFilename(raw), undefined);
  }
  const t = (key: string) => key;
  const sub = { ...track("1", "SubDL"), title: "SubDL", externalFilename: "C:\\cache\\temp.srt" };
  assert.deepEqual(fullSubtitleRow({ ...sub, prepared: true }, false, false, t), {
    title: "SubDL",
    detail: "",
  });
  assert.deepEqual(
    fullSubtitleRow({ ...sub, externalFilename: "C:\\Subs\\Local.srt" }, true, false, t),
    { title: "Local.srt", detail: "Imported" },
  );
  assert.equal(fullSubtitleRow(track("2"), false, true, t), undefined);
});

test("subtitle sources keep the order of their best match and merge spelling variants", () => {
  const groups = groupBySource(
    [track("1", "SubDL"), track("2"), track("3", "OpenSubtitles"), track("4", "subdl")],
    (t) => t.provider ?? "Embedded",
  );
  assert.deepEqual(
    groups.map((group) => [group.source, group.tracks.map((t) => t.id)]),
    [
      ["SubDL", ["1", "4"]],
      ["Embedded", ["2"]],
      ["OpenSubtitles", ["3"]],
    ],
  );
});
