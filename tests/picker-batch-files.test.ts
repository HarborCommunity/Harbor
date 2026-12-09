// @ts-expect-error Node test types are outside the browser tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are outside the browser tsconfig.
import test from "node:test";
import { parseStream } from "../src/lib/streams/parser.ts";

const torrentio = (lines: string[], filename?: string) =>
  parseStream({
    name: "Torrentio\n1080p",
    title: [...lines, "👤 35 💾 1.41 GB ⚙️ NyaaSi"].join("\n"),
    behaviorHints: filename ? { filename } : undefined,
  } as Parameters<typeof parseStream>[0]);

// The torrent's name and the file under it, as Torrentio listed them on 2026-12-08 for
// Jujutsu Kaisen S3E05, Chainsaw Man S1E05, My Hero Academia S1E01 and Breaking Bad S3E07.
const FILES_FROM_A_BATCH: Array<[torrent: string, file: string]> = [
  [
    "[Judas] Jujutsu Kaisen (Season 03) [1080p][HEVC x265 10bit][Dual-Audio][Multi-Subs] (Batch)",
    "[Judas] JUJUTSU KAISEN - S03E05v2.mkv",
  ],
  [
    "[Purple] Jujutsu Kaisen (2020) - S03 - The Culling Game Part 1 (BD 1080p HEVC x265 Opus 2.0) [Dual-Audio] | Jujutsu Kaisen: Shimetsu Kaiyuu Zenpen | 呪術廻戦 死滅回游 前編",
    "[Purple] JUJUTSU KAISEN - S03E05 (BD 1080p HEVC Opus 2.0).mkv",
  ],
  [
    "[SubsPlease] Jujutsu Kaisen (48-59) (1080p) [Batch]",
    "[SubsPlease] Jujutsu Kaisen - 52v2 (1080p) [BD72D14B].mkv",
  ],
  [
    "[SonicMaster] Jujutsu Kaisen Season 3 (BD 1080p HEVC) [Multi-Audio] [Multi-Sub]",
    "[SonicMaster] JUJUTSU KAISEN - S03E05 (BD 1080p HEVC Multi-Language).mkv",
  ],
  [
    "[Feibanyama] Jujutsu Kaisen S03E01-E12 [2160p][HEVC x265 10bit][Opus][Multi-Subs]",
    "[Feibanyama] Jujutsu Kaisen S03E05 [IQIYI WebRip 2160p HEVC OPUS Multi-Subs].mkv",
  ],
  [
    "Jujutsu Kaisen - S03 - Complete - 2160p HDR Ai 2.0 DualDub + MultiSubs MKV -Mesc",
    "Jujutsu Kaisen - S03E05 - Passion - 2160p HDR Ai Upscale -Mesc/Jujutsu Kaisen - S03E05 - Passion - 2160p HDR Ai Upscale -Mesc.mkv",
  ],
  [
    "Магическая битва / Jujutsu Kaisen [03x01-08 из 12] (2026) WEBRip 1080p | AniPlague",
    "[AniPlague] Jujutsu Kaisen Shimetsu Kaiyuu Zenpen - 05.mkv",
  ],
  [
    "Магическая битва: Смертельная миграция / Jujutsu Kaisen: Shimetsu Kaiyuu - Zenpen / Sorcery Fight: The Culling Game / JJK 3rd Season (ТВ-3 часть 1) [TV] [12 из 12] [RUS(ext) JAP+Sub] [2026 WEB-DL] [1080p]",
    "[BudLightSubs] Jujutsu Kaisen S3 - 05 [1080p].mkv",
  ],
  ["Jujutsu Kaisen 2020 S01E48-E59", "Jujutsu Kaisen 2020 S01E52-[1080p][BDRIP][AV1.OPUS].mkv"],
  [
    "Jujutsu Kaisen (2020) [tmdbid-95479]",
    "Season 01/Jujutsu Kaisen - S01E52 - Pasión - [WEB-DL-1080p][Dolby Digital Plus 2.0][x264] - [spa, eng, jpn] - LasCositas.mkv",
  ],
  [
    "[Anime Time] Jujutsu Kaisen (Season 1 2 3 & Fixed S03E05 S03E06 + Movie) [BD] [Dual Audio][1080p][HEVC 10bit x265][OPUS][Eng Sub] [Batch]",
    "Season 3/Jujutsu Kaisen - S03E05 - Passion.mkv",
  ],
  [
    "[Anime Time] Jujutsu Kaisen (Episodes 3 4 5 (Fixed) 12) [BD] [Dual Audio][1080p][HEVC 10bit x265][OPUS][Eng Sub] [Batch]",
    "Jujutsu Kaisen - S03E05 - Passion.mkv",
  ],
  [
    "[Xspitfire911] Jujutsu Kaisen S01 >S03+FILM BDRIP 1080p X265 10b…",
    "Jujutsu Kaisen S03/[Xspitfire911] Jujutsu Kaisen S03E05 BDRIP 1080p X265 10bit VOSTFR.mkv",
  ],
  [
    "[SonicMaster] Jujutsu Kaisen (2026) S3 Vol. 2 [BD Remux 1080p AVC FLAC 2.0]",
    "[SonicMaster] Jujutsu Kaisen - S03E05 (BD Remux 1080p AVC FLAC).mkv",
  ],
  [
    "[NanakoRaws] Jujutsu Kaisen S3 01-12 (TV 1080p HEVC AAC)",
    "[NanakoRaws] Jujutsu Kaisen S3 - 05 (TBS TV 1080p HEVC AAC).mkv",
  ],
  [
    "05-1080P-.MKV.Chainsaw Man S01E01-05 WEB-DL 1080p DUAL 2.0",
    "Chainsaw Man S01E05 WEB-DL 1080p DUAL 2.0.mkv",
  ],
  [
    "[Almighty] Chainsaw Man Vol.2 [BD 1920x1080 x264 10bit FLAC][Multi Subs]",
    "[Almighty] Chainsaw Man - 05 [BD 1920x1080p x264 10bit FLAC].mkv",
  ],
  [
    "[Majasato]MyHeroAcademia_S1_Vol1[German+Japanese_Dual_Audio][EP_1-5][DVD]",
    "01_Izuku Midoriya-Origin.mkv",
  ],
  [
    "[AntBnecn] My Hero Academia S00E16-E19 (Memories OVA) [1080p WEB]",
    "[AntBnecn] My Hero Academia Memories - 01 [1080p WEB] [5E94E069].mkv",
  ],
  ["Breaking.Bad S01E01-S05E16", "Breaking.Bad-S03E07-One.Minute.mp4"],
  ["Breaking Bad", "Season 3/Breaking.Bad.S03E07.HDTV.XviD-LOL.avi"],
  [
    "[Modders Bay 4K] Chainsaw Man [UHD 2160P] 01 - 08",
    "[Modders Bay 4K] Chainsaw Man [UHD 2160P]  Episode 05.mp4",
  ],
  [
    "Breaking Bad Seasons 1 - 2 - 3 - 4 - 5 [NVEnc H265 1080p] [AAC 6Ch]",
    "Breaking Bad Season 3 [NVEnc H265 1080p] [AAC 6Ch]/[S03.E07] Breaking Bad - One Minute.mp4",
  ],
  [
    "Breaking Bad S03e01-13 [1080p Ita Eng Spa h265 10bit SubS][MirCrewRelease] byMe7alh",
    "Breaking.Bed.S03e07.Ita.Eng.Spa.1080p.h265.SubS-Me7alh.mkv",
  ],
  // Written for the test: the other ways a torrent names several episodes.
  ["A Show E01-E12 1080p WEB-DL", "A.Show.E05.1080p.mkv"],
  ["[Group] A Show - 12 episodes [1080p]", "[Group] A Show - 05 [1080p].mkv"],
  ["[Group] A Show - 26 [Complete] [1080p]", "[Group] A Show - 05 [1080p].mkv"],
  ["A Show S03 Episode 1 thru 13 1080p", "A.Show.S03E05.1080p.mkv"],
  ["[Group] A Show - 01 ~ 12 [1080p]", "[Group] A Show - 05 [1080p].mkv"],
  ["A Show Episodes 1 to 12 1080p", "A.Show.E05.1080p.mkv"],
  ["A Show S01E01 S01E02 S01E03 1080p", "A.Show.S01E02.1080p.mkv"],
  ["[Group] A Show - 2024 [1080p]", "[Group] A Show - 05 [1080p].mkv"],
  ["[Group] A Show Season 3 [1080p]", "[Group] A Show - 05 [1080p].ts"],
  ["[Group] A Show Season 3 [1080p]", "[Group] A Show - 05 [1080p].m2ts"],
  ["[Group] A Show Season 3 [1080p]", "[Group] A Show - 05 [1080p].mpg"],
  // One episode's code, or its number, where a range starts.
  ["A Show S03E01 thru E13 1080p", "A.Show.S03E05.1080p.mkv"],
  ["A Show S01 E01~E12 1080p", "A.Show.S01E05.1080p.mkv"],
  ["[Group] A Show 100 - 01 ~ 12 [1080p]", "[Group] A Show 100 - 05 [1080p].mkv"],
  ["A Show E01~E12 1080p", "A.Show.E05.1080p.mkv"],
  ["A Show E01 to E12 1080p", "A.Show.E05.1080p.mkv"],
  ["A Show S01E01E02E03 1080p", "A.Show.S01E02.1080p.mkv"],
  // A picture's size is no episode.
  ["A Show Season 1 720x480 DVDRip", "A.Show.S01E05.DVDRip.mkv"],
];

for (const [torrent, file] of FILES_FROM_A_BATCH) {
  test(`a file under a torrent of several episodes is from a batch: ${torrent}`, () => {
    assert.equal(torrentio([torrent, file], file.split("/").pop()).fromBatch, true);
  });
}

// Both listed for Jujutsu Kaisen S3E05: one episode with other files beside it.
const ONE_EPISODE_TORRENTS: Array<[torrent: string, file: string]> = [
  [
    "Jujutsu Kaisen - S03E05 - Passion - 2160p HDR Ai U2.0 Multi MKV Ver2 -Mesc",
    "Jujutsu Kaisen - S03E05 - Passion - 2160p HDR Ai Upscale -Mesc.mkv",
  ],
  [
    "Jujutsu Kaisen - S03E05 - Passion - 2160p HDR Ai Upscale 2.0 Multi MKV -Mesc",
    "Jujutsu Kaisen - S03E05 - Passion - 2160p HDR Ai Upscale -Mesc.mkv",
  ],
  // Written for the test: the other ways a torrent names one episode.
  ["[Group] A Show - 52 [1080p]", "[Group] A Show - 52 [1080p] [70834558].mkv"],
  ["[Group] A Show - 1090v2 (1080p)", "[Group] A Show - 1090v2 (1080p) [70834558].mkv"],
  ["A Show Episode 5 1080p WEB-DL", "a.show.e05.1080p.mkv"],
  ["A.Show.E05.1080p.WEB-DL", "a.show.e05.1080p.mkv"],
  ["A Show 3x05 1080p WEB-DL", "a.show.3x05.1080p.mkv"],
  ["A Show S00E16 (OVA) [1080p WEB]", "A Show - OVA [1080p WEB].mkv"],
  ["A Show S03E05 (52) [1080p]", "A Show - 52 [1080p].mkv"],
  ["[Group] A Show 100 - 05 [1080p]", "[Group] A Show 100 - 05 [1080p] [70834558].mkv"],
  // Two numbers that rise beside one episode's own code are no range of episodes.
  ["A Show S01E05 1-800-Missing 1080p", "A.Show.S01E05.1080p.mkv"],
  ["A.Show.S01E05.1080p.WEB-DL.DTS-HD.MA.5.1-7.1", "A.Show.S01E05.1080p.mkv"],
  ["A Show S01E05 (2010-2013) 1080p", "A.Show.S01E05.1080p.mkv"],
  ["A Show S01E05 - Part 1-2 1080p", "A.Show.S01E05.1080p.mkv"],
  // A picture's size after a dash is no end of a range.
  ["Jujutsu Kaisen - S03E05 - 1080p WEB 2.0 x265", "Jujutsu Kaisen - S03E05.mkv"],
  [
    "Boku no Hero Academia - Memories - S01E01 - 1080p WEB x264 -NanDesuKa",
    "Boku no Hero Academia - Memories - S01E01 - 1080p WEB x264 -NanDesuKa.mkv",
  ],
  ["[Group] A Show - 05 - 720p [AAC]", "[Group] A Show - 05 [720p].mkv"],
  ["A Show E05 - 4K HDR", "A.Show.E05.4K.mkv"],
  ["A Show S01E05 - 1080i HDTV", "A.Show.S01E05.1080i.mkv"],
];

for (const [torrent, file] of ONE_EPISODE_TORRENTS) {
  test(`a file under a torrent of one episode is not from a batch: ${torrent}`, () => {
    assert.equal(torrentio([torrent, file], file).fromBatch, false);
  });
}

// Listed for Jujutsu Kaisen S3E05 with no file line under the name.
for (const [name, filename] of [
  [
    "[SubsPlease] Jujutsu Kaisen - 52 (1080p) [70834558].mkv",
    "[SubsPlease] Jujutsu Kaisen - 52 (1080p) [70834558].mkv",
  ],
  [
    "[EMBER] Jujutsu Kaisen S03E05 [1080p] [Dual Audio HEVC WEBRip DDP] (Jujutsu Kaisen: Shimetsu Kaiyuu Zenpen | The Culling Game Part 1)",
    "[EMBER] Jujutsu Kaisen S3 - 05.mkv",
  ],
  ["Jujutsu Kaisen - 52 UHDRip", "video.mkv"],
]) {
  test(`a source with no file line under its name is not from a batch: ${name}`, () => {
    assert.equal(torrentio([name], filename).fromBatch, false);
  });
}

// Listed with no file line, but the add-on plays a file deep inside the torrent.
for (const [name, fileIdx, filename] of [
  ["Chainsaw Man S01", 4, "Chainsaw Man S01E05.mkv"],
  ["Breaking Bad", 45, "Breaking Bad 3x07 - One Minute.mp4"],
] as const) {
  test(`a file the add-on picks out of a torrent of several episodes is from a batch: ${name}`, () => {
    const stream = parseStream({
      name: "Torrentio\n1080p",
      title: `${name}\n👤 18 💾 192.14 MB ⚙️ TorrentGalaxy`,
      fileIdx,
      behaviorHints: { filename },
    } as Parameters<typeof parseStream>[0]);
    assert.equal(stream.fromBatch, true);
  });
}

test("a file the add-on picks out of a torrent of one episode is not from a batch", () => {
  const stream = parseStream({
    name: "Torrentio\n1080p",
    title: "[Group] A Show - S03E05 [1080p]\n👤 18 💾 192.14 MB ⚙️ NyaaSi",
    fileIdx: 1,
    behaviorHints: { filename: "[Group] A Show - S03E05 [1080p].mkv" },
  } as Parameters<typeof parseStream>[0]);
  assert.equal(stream.fromBatch, false);
  const first = parseStream({
    name: "Torrentio\n1080p",
    title: "Chainsaw Man S01\n👤 18 💾 192.14 MB ⚙️ TorrentGalaxy",
    fileIdx: 0,
    behaviorHints: { filename: "Chainsaw Man S01E01.mkv" },
  } as Parameters<typeof parseStream>[0]);
  assert.equal(first.fromBatch, false, "the first file is no sign the torrent holds more");
  const film = parseStream({
    name: "Torrentio\n1080p",
    title: "Dune Part Two 2024 1080p WEB-DL\n👤 18 💾 7.97 GB ⚙️ ThePirateBay",
    fileIdx: 1,
    behaviorHints: { filename: "Dune.Part.Two.2024.1080p.WEB-DL.mkv" },
  } as Parameters<typeof parseStream>[0]);
  assert.equal(film.fromBatch, false, "a film after its sample");
});

test("a file line is found however the lines are written", () => {
  const read = (fields: Record<string, string>) =>
    parseStream({
      name: "Other\n1080p",
      infoHash: "a".repeat(40),
      ...fields,
    } as Parameters<typeof parseStream>[0]).fromBatch;
  const [torrent, file] = [
    "[Group] A Show Season 3 [1080p]",
    "[Group] A Show - S03E05 [1080p].mkv",
  ];
  assert.equal(
    read({ title: `${torrent}\r\n${file}\r\n👤 35 💾 1.41 GB ⚙️ NyaaSi` }),
    true,
    "Windows line ends",
  );
  assert.equal(read({ title: `  ${torrent}  \n  ${file}  ` }), true, "spaces around");
  assert.equal(read({ title: `${torrent}\n\n${file}` }), true, "a blank line between");
  assert.equal(read({ title: "", description: `${torrent}\n${file}` }), true, "an empty title");
  assert.equal(read({ title: `${torrent}\n${file}.part` }), false, "no video file");
});

test("a whole pack with no file named stays a pack and is not a file from a batch", () => {
  const pack = torrentio(["[Group] Jujutsu Kaisen S3 [1080p]"]);
  assert.equal(pack.seasonPack, true);
  assert.equal(pack.fromBatch, false);
});

test("a second line that is not a file name does not make a batch", () => {
  const stream = parseStream({
    name: "Torrentio\n1080p",
    title: "[Group] A Show Season 3 [1080p]\nDubbed / Dual Audio\n👤 35 💾 1.41 GB ⚙️ NyaaSi",
  } as Parameters<typeof parseStream>[0]);
  assert.equal(stream.fromBatch, false);
});

test("lines that an add-on labels with a picture are not read as torrent and file", () => {
  const stream = parseStream({
    name: "Other\n1080p",
    description: "🎬 A Show (2020)\n📄 A.Show.S03E05.1080p.WEB-DL.mkv\n💾 1.41 GB",
    infoHash: "a".repeat(40),
  } as Parameters<typeof parseStream>[0]);
  assert.equal(stream.fromBatch, false);
});

test("two such lines of a source that is not a torrent do not make a batch", () => {
  const stream = parseStream({
    name: "Other\n1080p",
    description: "A Show\nA.Show.S03E05.1080p.WEB-DL.mkv\n1.41 GB",
  } as Parameters<typeof parseStream>[0]);
  assert.equal(stream.fromBatch, false);
});

test("an add-on that writes the two lines in its description is read the same way", () => {
  const stream = parseStream({
    name: "Other\n1080p",
    description: "[Group] A Show Season 3 [1080p]\n[Group] A Show - S03E05 [1080p].mkv\n💾 1.41 GB",
    infoHash: "a".repeat(40),
  } as Parameters<typeof parseStream>[0]);
  assert.equal(stream.fromBatch, true);
});

test("a file from a batch is not turned into a whole pack", () => {
  const [torrent, file] = FILES_FROM_A_BATCH[0];
  assert.equal(torrentio([torrent, file], file).seasonPack, false);
});
