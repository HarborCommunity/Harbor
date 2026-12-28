import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { normalizeArabic } from "@/lib/iptv/rtl";
import * as titleSearch from "@/lib/iptv/title-search";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const found = (query: string, titles: string[]) =>
  titleSearch.searchTitles(titles, titles.map(normalizeArabic), normalizeArabic(query));

test("a title that is the word goes before all that only have its letters", () => {
  const titles = [
    "The Director",
    "Total Recall",
    "The Rec Room",
    "Recoil",
    "Rec 2",
    "Something else",
    "[REC] (2007)",
    "Rec",
  ];
  assert.deepEqual(found("rec", titles), [
    "[REC] (2007)",
    "Rec",
    "Rec 2",
    "Recoil",
    "The Rec Room",
    "Total Recall",
    "The Director",
  ]);
});

test("titles that fit equally well keep the order of the playlist", () => {
  const titles = ["Alien 3", "Aliens", "Alien Covenant", "Alien", "Alien 2"];
  assert.deepEqual(found("alien", titles), [
    "Alien",
    "Alien 3",
    "Alien Covenant",
    "Alien 2",
    "Aliens",
  ]);
});

test("the best place of the word in a title counts, not the first", () => {
  assert.deepEqual(found("art", ["The Party of Art", "Smart"]), ["The Party of Art", "Smart"]);
  assert.deepEqual(found("art", ["Smart", "The Party of Art"]), ["The Party of Art", "Smart"]);
});

test("words in Arabic letters have a beginning and an end, too", () => {
  assert.deepEqual(found("باب", ["الباب", "باب الحارة", "باب"]), ["باب", "باب الحارة", "الباب"]);
});

test("the marks of a Hindi word belong to it", () => {
  assert.deepEqual(found("राम", ["रामायण", "राम राज्य"]), ["राम राज्य", "रामायण"]);
});

test("without a word everything is there as it was", () => {
  const titles = ["B", "A"];
  assert.equal(found("", titles), titles);
});

test("Movies and Shows of a playlist show the best title first", () =>
  withDomPage(async (page) => {
    const titles = ["The Director", "Rec"];
    const library = {
      movies: titles.map((title) => ({ id: title, title, logo: null, year: null })),
      series: titles.map((title) => ({ id: title, title, logo: null, episodes: [], seasons: [] })),
    };
    let tab = "movies";
    const { PlaylistVodView } = evaluateModule(
      "src/views/playlist-vod.tsx",
      quietImports({
        "@/lib/i18n": { useT: () => (text: string) => text },
        "@/lib/settings": { useSettings: () => ({ settings: {} }) },
        "@/lib/view": { useView: () => ({}), useScrollMemory() {} },
        "@/lib/chosen": { chosen: () => ({}) },
        "@/lib/iptv/rtl": { normalizeArabic },
        "@/lib/iptv/title-search": titleSearch,
        "@/lib/iptv/vod": { buildVodLibrary: () => library },
        "@/lib/iptv/store": { getCachedPlaylist: () => ({}) },
        "@/lib/session-state": {
          useSessionState: (key: string, initial: unknown) =>
            React.useState(key === "vod.query" ? "rec" : key === "vod.tab" ? tab : initial),
        },
        "./playlist-vod/use-vod-sources": {
          useVodSources: () => ({ sources: [{ id: "one", name: "One" }], activeId: "one" }),
        },
        "./playlist-vod/use-xtream-vod-library": { useXtreamVodLibrary: () => ({ library }) },
        "./live/hooks/use-iptv-playlist": {
          useIptvPlaylist: () => ({ state: { kind: "ready", playlist: {} } }),
        },
        "./playlist-vod/vod-card": {
          VodCard: ({ title }: { title: string }) => <p className="card">{title}</p>,
        },
      }),
    );
    for (tab of ["movies", "series"]) {
      await page.render(<PlaylistVodView key={tab} active />);
      const cards = [...page.document.querySelectorAll(".card")].map((card) => card.textContent);
      assert.deepEqual(cards, ["Rec", "The Director"], tab);
    }
  }));
