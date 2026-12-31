import assert from "node:assert/strict";
import test from "node:test";
import { fullSubtitleRow, groupBySource } from "../src/components/player/subtitle-menu/utils.ts";
import { subtitleFilename } from "../src/lib/subtitles/track-label.ts";
import { mpvBridgeHarness } from "./helpers/mpv-bridge-harness.ts";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";
import type { TrackInfo } from "../src/lib/player/bridge";
import { persistablePlaybackSubtitle } from "../src/lib/player/playback-history-source.ts";
import type { PlayerSrc } from "../src/lib/view";
import { searchWyzie } from "../src/lib/subtitles/providers/wyzie.ts";
import { releaseOf, subtitleLoadMetadataOf } from "../src/lib/subtitles/provider-label.ts";
import {
  rememberedChoiceFromLoad,
  rememberedFromChoice,
  rememberedSubtitleLoadMetadata,
} from "../src/lib/subtitles/subtitle-memory.ts";

const track = (id: string, provider?: string) =>
  ({ id, provider, external: !!provider }) as unknown as TrackInfo;

const t = (key: string) => key;

test("a dropped subtitle keeps its filename on restore and its short compact title", async () => {
  let drop!: (event: unknown) => void;
  let saved!: Parameters<typeof rememberedSubtitleLoadMetadata>[0];
  const hook = hookHarness(
    "src/views/player/hooks/use-sub-drop.ts",
    "useSubDrop",
    {
      "@tauri-apps/api/webview": {
        getCurrentWebview: () => ({
          onDragDropEvent: (handler: typeof drop) => {
            drop = handler;
            return () => {};
          },
        }),
      },
      "@/lib/fs-scope": { allowFsPaths: async () => {} },
      "@/lib/i18n": { t },
      "@/lib/player-prefs": { writePlayerPrefs() {} },
      "@/lib/player/imported-subs": { markImportedSub() {} },
      "@/lib/subtitles/subtitle-memory": {
        writeRememberedSub: (_key: string, choice: typeof saved) => (saved = choice),
      },
    },
    { window: { __TAURI_INTERNALS__: {}, setTimeout() {} } },
  );
  hook.render({ current: { addSubtitle: async () => true } }, "movie", "media");
  await flushPromises();
  drop({ payload: { type: "drop", paths: ["C:\\Subs\\Some.Movie.en.ass"] } });
  await flushPromises();
  hook.unmount();
  assert.equal(saved.title, "Some.Movie.en");
  assert.equal(rememberedSubtitleLoadMetadata(saved).rawFilename, "Some.Movie.en.ass");
});

test("generated and restored files keep their display titles instead of work filenames", async () => {
  const h = mpvBridgeHarness();
  await h.bridge.load({ url: "fixture.mkv" });
  const synced = "C:/subs/autosync-1767034567890.srt";
  const live = "C:/subs/synced-00112233.srt";
  const cached = "C:/subs/selected-e04b3ed7.srt";
  const local = "C:/subs/My.Subtitles.srt";
  await h.bridge.addSubtitle(synced, undefined, "Synced (SRT)", true);
  await h.bridge.addSubtitle(live, "en", "Synced (SRT) · English", true, {
    provider: "Harbor Live Sync",
    providerDerived: false,
    format: "srt",
  });
  await h.bridge.addSubtitle(
    cached,
    "en",
    "Some Movie 2023",
    true,
    rememberedSubtitleLoadMetadata({ source: cached, imported: true }),
  );
  await h.bridge.addSubtitle(local, "en", "Local", true, { imported: true });
  h.emit(
    "track-list",
    [synced, live, cached, local].map((path, i) => ({
      type: "sub",
      id: i + 1,
      external: true,
      "external-filename": path,
    })),
  );
  assert.deepEqual(
    h.snapshot().subtitleTracks.map((sub) => fullSubtitleRow(sub, !!sub.imported, false, t)?.title),
    ["Synced (SRT)", "Synced (SRT) · English", "Some Movie 2023", "My.Subtitles.srt"],
  );
});

test("remembered season packs retain the selected episode filename and pack release", async () => {
  const source = "C:/subs/selected-e04b3ed7.srt";
  const release = "Show.S02.COMPLETE.1080p.WEB-DL-GRP";
  const filename = "Show.S02E03.en.srt";
  const choice = rememberedChoiceFromLoad(source, "en", "Show", {
    rawFilename: "English/" + filename,
    provider: "SubDL",
    release,
    imported: true,
    providerDerived: false,
  });
  const stored = JSON.parse(JSON.stringify(rememberedFromChoice(choice)));
  const history = persistablePlaybackSubtitle(stored, { url: "fixture.mkv" } as PlayerSrc);
  assert.equal(history?.rawFilename, filename);
  const metadata = rememberedSubtitleLoadMetadata(stored);
  assert.equal(metadata.rawFilename, filename);
  const h = mpvBridgeHarness();
  await h.bridge.load({ url: "fixture.mkv" });
  await h.bridge.addSubtitle(source, "en", "Show", true, metadata);
  h.emit("track-list", [{ type: "sub", id: 9, external: true, "external-filename": source }]);
  const [sub] = h.snapshot().subtitleTracks;
  assert.equal(rememberedSubtitleLoadMetadata(rememberedFromChoice(sub)).rawFilename, filename);
  const row = fullSubtitleRow(sub, true, false, t);
  assert.equal(row?.title, filename);
  assert.ok(row?.detail.includes(release));
});

test("Wyzie's numbered placeholder isn't a release when only a filename is supplied", async () => {
  const fileName = "Some.Movie.2023.1080p.WEB.srt";
  const [result] = await searchWyzie({ imdbId: "tt1234567" }, "fixture", async () =>
    Response.json([{ url: "https://example.test/1", language: "en", fileName }]),
  );
  assert.equal(releaseOf(result), undefined);
  const metadata = subtitleLoadMetadataOf(result);
  const row = fullSubtitleRow(
    {
      ...track("1", metadata.provider),
      release: metadata.release,
      subtitleFilename: subtitleFilename(metadata.rawFilename),
      title: result.title,
    },
    false,
    false,
    t,
  );
  assert.deepEqual(row, { title: fileName, detail: "Wyzie" });
});

test("full rows distinguish format and accessibility without repeating a grouped source", () => {
  const base = { ...track("1", "SubDL"), release: "The.Example.2023", codec: "subrip" };
  for (const [extra, label] of [
    [{}, "SRT"],
    [{ format: "ass" }, "ASS"],
    [{ codec: "hdmv_pgs_subtitle" }, "PGS"],
    [{ codec: "hdmv_pgs_subtitle" }, "Position and size only"],
    [{ hearingImpaired: true }, "Hearing impaired"],
    [{ forced: true }, "Forced"],
    [{ machineTranslated: true }, "Machine-translated"],
    [{ timingStatus: "aligned" }, "Audio verified"],
  ] as const) {
    const row = fullSubtitleRow({ ...base, ...extra }, false, false, t, true);
    assert.ok(row?.detail.includes(label), label);
    assert.ok(!row?.detail.includes("SubDL"));
  }
});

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
  for (const name of [
    "#Alive.2020.1080p.srt",
    "What.If...?.S01E01.srt",
    "Mission: Impossible (1996).srt",
    "Re:ZERO.S01E01.ass",
  ]) {
    assert.equal(subtitleFilename(name), name);
  }
  for (const raw of [
    "https://example.test/private/track.srt",
    "api/file?token=abc.srt",
    "movie.mkv",
    "blob:track.srt",
    "//example.test/private.srt",
    "data:text/plain,private.srt",
    "https://example.test/get?file=Movie.srt",
  ]) {
    assert.equal(subtitleFilename(raw), undefined);
    const choice = rememberedChoiceFromLoad("local.srt", "en", "Example", { rawFilename: raw });
    assert.equal(
      rememberedSubtitleLoadMetadata(rememberedFromChoice(choice)).rawFilename,
      undefined,
    );
  }
  const t = (key: string) => key;
  const sub = { ...track("1", "SubDL"), title: "SubDL", externalFilename: "C:\\cache\\temp.srt" };
  assert.deepEqual(fullSubtitleRow({ ...sub, prepared: true }, false, false, t), {
    title: "SubDL",
    detail: "",
  });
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
