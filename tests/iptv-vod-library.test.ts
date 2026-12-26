// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import type { IptvChannel, IptvPlaylist } from "../src/lib/iptv/types.ts";
import { classifyChannel } from "../src/lib/iptv/vod-classify.ts";
import { buildVodLibrary } from "../src/lib/iptv/vod.ts";

const channel: IptvChannel = {
  id: "fixture",
  tvgId: null,
  name: "",
  logo: null,
  group: null,
  url: "",
  catchupSource: null,
  durationSec: null,
  attrs: {},
};
const playlist: IptvPlaylist = {
  id: "p",
  name: "Fixture",
  url: "https://fixture.invalid/list.m3u",
  epgUrl: null,
  channels: [],
  fetchedAt: 0,
  groups: [],
};

const library = (kind: "movie" | "series", names: string[]) => {
  const channels = names.map((name, i) => ({
    ...channel,
    id: `fixture-${i}`,
    name,
    url: `https://fixture.invalid/${kind}/${i}.mkv`,
  }));
  return buildVodLibrary([{ ...playlist, channels }], new Map());
};

const scripts = {
  Arabic: ["الفيل الأزرق", "ولاد رزق", "كازابلانكا"],
  Cyrillic: ["Текст", "Холоп", "Лёд"],
  Chinese: ["流浪地球", "少年的你", "哪吒之魔童降世"],
  Greek: ["Ευτυχία", "Η Μπαλάντα", "Φαντασία"],
  "Hindi, where only the vowel signs differ": ["काल", "कील", "कूल"],
  "Thai, where only the tone marks differ": ["ขาว", "ข่าว", "ข้าว"],
  symbols: ["???", "!!!", "***"],
  "Latin, where only the number differs": ["Saga 1", "Saga 2", "Saga 3"],
};

for (const [script, titles] of Object.entries(scripts)) {
  test(`movies of one year stay apart: ${script}`, () => {
    const found = library(
      "movie",
      titles.map((title) => `${title} (2019)`),
    ).movies.map((m) => m.title);
    assert.deepEqual([...found].sort(), [...titles].sort());
  });

  test(`series stay apart and get their own id: ${script}`, () => {
    const { series } = library(
      "series",
      titles.flatMap((title) => [`${title} S01 E01`, `${title} S01 E02`]),
    );
    assert.deepEqual(series.map((s) => s.title).sort(), [...titles].sort());
    assert.deepEqual(
      series.map((s) => s.episodes.length),
      [2, 2, 2],
    );
    assert.equal(new Set(series.map((s) => s.id)).size, 3);
  });
}

const ids = (titles: string[]) =>
  Object.fromEntries(
    library(
      "series",
      titles.map((title) => `${title} S01 E01`),
    ).series.map((s) => [s.title, s.id.replace("vod:series:p:", "")]),
  );

test("a series keeps the id its saved progress is under", () => {
  assert.deepEqual(
    ids(["The Wire", "Am\u00e9lie", "\u00c9", "Naruto \u0646\u0627\u0631\u0648\u062a\u0648"]),
    {
      "The Wire": "the-wire",
      "Am\u00e9lie": "am-lie",
      "\u00c9": "\u00e9",
      "Naruto \u0646\u0627\u0631\u0648\u062a\u0648": "naruto",
    },
  );
});

test("series that shared an id are told apart the same way in any order", () => {
  const titles = ["Am\u00e9lie", "Am\u00e8lie", "am-lie"];
  const expected = {
    "Am\u00e9lie": "am\u00e9lie",
    "Am\u00e8lie": "am\u00e8lie",
    "am-lie": "am-lie",
  };
  assert.deepEqual(ids(titles), expected);
  assert.deepEqual(ids([...titles].reverse()), expected);
});

test("copies of one movie still count as one", () => {
  const copies = [
    ["EN - Joker (2019)", "4K - JOKER (2019)", "Joker. (2019) 1080p"],
    ["AR - ولاد رزق (2019)", "ولاد رزق (2019) 1080p"],
    ["Amélie (2001)", "Ame\u0301lie (2001)"],
  ];
  for (const names of copies) assert.equal(library("movie", names).movies.length, 1, names[0]);
});

test("the same title from another year is another movie", () => {
  assert.equal(library("movie", ["Дюна (1984)", "Дюна (2021)"]).movies.length, 2);
});

const numbers = (names: string[]) =>
  Object.fromEntries(
    library("series", names).series.map((s) => [
      s.title,
      s.episodes.map((e) => `${e.season}x${e.episode}`),
    ]),
  );

test("episodes numbered in words belong to one show, whatever the language", () => {
  for (const [names, show, expected] of [
    [["الدم المشروك الحلقة 1", "الدم المشروك - الحلقة ٢"], "الدم المشروك", ["1x1", "1x2"]],
    [
      ["باب الحارة الموسم الثاني الحلقة 1", "باب الحارة الجزء 3 الحلقة 1"],
      "باب الحارة",
      ["2x1", "3x1"],
    ],
    [["Кухня 1 сезон 2 серия", "Кухня Сезон 2 Серия 1"], "Кухня", ["1x2", "2x1"]],
    [["Ezel 1. Sezon 5. Bölüm", "Ezel Bölüm 6"], "Ezel", ["1x5", "1x6"]],
    [["Dark Staffel 2 Folge 3", "Dark Season 2 Episode 4"], "Dark", ["2x3", "2x4"]],
    [["Lupin Saison 1 Épisode 2", "Lupin S01 EP03"], "Lupin", ["1x2", "1x3"]],
    [["Elite Temporada 1 Capítulo 2", "Elite T1 E3"], "Elite", ["1x2", "1x3"]],
    [["名探偵コナン 第10話", "第11話 名探偵コナン"], "名探偵コナン", ["1x10", "1x11"]],
    [["오징어 게임 시즌 2 3화"], "오징어 게임", ["2x3"]],
    [["One Piece S01E1050", "One Piece Episode 1051"], "One Piece", ["1x1050", "1x1051"]],
  ] as const) {
    assert.deepEqual(numbers([...names]), { [show]: expected }, names[0]);
  }
});

test("no two episodes of a show share a number", () => {
  assert.deepEqual(numbers(["Show S01E00", "Show S01E01", "Show S01E02"]), {
    Show: ["1x0", "1x1", "1x2"],
  });
  assert.deepEqual(numbers(["Show", "Show S01E01", "Show S01E02"]), {
    Show: ["1x1", "1x2", "1x3"],
  });
  assert.deepEqual(numbers(["Show S01E01 1080p", "Show S01E01 4K", "Show S01E02"]), {
    Show: ["1x1", "1x2"],
  });
});

test("episodes without a number follow the numbers in their addresses", () => {
  const names = ["Show - Ten", "Show - Two", "Show - Nine"];
  const { series } = buildVodLibrary(
    [
      {
        ...playlist,
        channels: names.map((name, i) => ({
          ...channel,
          id: name,
          name,
          url: `https://fixture.invalid/series/${[10, 2, 9][i]}.mkv`,
        })),
      },
    ],
    new Map(),
  );
  assert.deepEqual(
    series[0].episodes.map((e) => e.title),
    ["Show - Two", "Show - Nine", "Show - Ten"],
  );
});

test("a video file named or grouped as an episode is one, and a film is not", () => {
  const kind = (name: string, group: string, url = "https://fixture.invalid/file.mkv") =>
    classifyChannel({ ...channel, name, group, url });
  for (const [name, group] of [
    ["Breaking Bad S01E02", "Netflix"],
    ["الدم المشروك الحلقة 5", "رمضان"],
    ["Кухня 2 серия", "Kids"],
    ["Pilot", "مسلسلات عربية"],
    ["Pilot", "DİZİLER"],
    ["Pilot", "Сериалы"],
  ]) {
    assert.equal(kind(name, group), "series", `${name} in ${group}`);
  }
  for (const [name, group] of [
    ["John Wick: Capítulo 4", "Acción"],
    ["Star Wars Episode 4", "Sci-Fi"],
    ["8x10 Tasveer", "Hindi"],
  ]) {
    assert.equal(kind(name, group), "movie", `${name} in ${group}`);
  }
  // Live channels often have no extension, so a group name alone says nothing there.
  assert.equal(kind("Канал", "Сериалы", "https://fixture.invalid/user/pass/1"), "live");
});
