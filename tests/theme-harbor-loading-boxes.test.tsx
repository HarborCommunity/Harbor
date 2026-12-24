import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ReactElement, ReactNode } from "react";
import { cssRules, cssValue } from "./helpers/css-rules.ts";
import { evaluateModule, quietImports, withDomPage, type DomPage } from "./helpers/module-dom.ts";

// Loading boxes are drawn in a part of a dark grey. On Harbor's nearly black ground they could not
// be seen, so there the grey is a brighter one.
const css = readFileSync(new URL("../src/themes/harbor/harbor.css", import.meta.url), "utf8");
const rules = cssRules(css).filter((rule) => !rule.media);
const BOX = /(?:^|\s)bg-(elevated|raised)\/\d+/;
const BRIGHTER = "--harbor-loading-box";

/** The grey a box is mixed from: what the sheet says about the nearest element that has a say. */
function grey(box: Element): string {
  const name = `--color-${BOX.exec(box.className)?.[1]}`;
  for (let at: Element | null = box; at; at = at.parentElement) {
    const value = cssValue(rules, at, name);
    if (value) return value;
  }
  return "the page's own";
}

const wear = (dom: DomPage, look: string, bigPicture = false) => {
  dom.document.documentElement.dataset.themeCard = look;
  dom.document.documentElement.dataset.bigPicture = String(bigPicture);
};

const Row = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
const imports = {
  "@/components/row": { Row },
  "@/lib/i18n": { useT: () => (text: string) => text, useUiLanguage: () => "en" },
};
const load = (file: string, more: Record<string, unknown> = {}) =>
  evaluateModule(file, quietImports({ ...imports, ...more }));

const places: [string, () => ReactElement][] = [
  [
    "a shelf of music",
    () => {
      const { MusicCatalogRow } = load("src/components/music/music-catalog-row.tsx", {
        "@/components/music/music-item-menu": { useMusicItemMenu: () => ({}) },
        "./use-music-catalog-playback": { useMusicCatalogPlayback: () => ({}) },
      });
      return <MusicCatalogRow row={{ id: "new", title: "New", items: [] }} status="loading" />;
    },
  ],
  [
    "the tracks of a music page",
    () => {
      const { MusicTrackGridSkeleton } = load("src/components/music/music-track-grid.tsx");
      return <MusicTrackGridSkeleton />;
    },
  ],
  [
    "Manga",
    () => {
      const { SkeletonGrid } = load("src/views/manga/manga-browse/states.tsx");
      return <SkeletonGrid />;
    },
  ],
  [
    "the people of an award",
    () => {
      const { PeopleRail } = load("src/views/award/people-rail.tsx");
      return <PeopleRail title="Winners" people={[]} loading tint="gold" />;
    },
  ],
  [
    "the channels to choose from",
    () => {
      const { ChannelPicker } = load("src/views/multiview/channel-picker.tsx", {
        "@/lib/iptv/favorites": { useFavorites: () => new Set() },
      });
      return (
        <ChannelPicker
          slot={0}
          channels={[]}
          epg={null}
          sources={[]}
          playlists={new Map()}
          loading
          onPick={() => {}}
          onClose={() => {}}
        />
      );
    },
  ],
  [
    "the teams to choose from",
    () => {
      const { TeamPicker } = load("src/views/sports/team-picker.tsx", {
        "react-dom": { createPortal: (children: ReactNode) => children },
        "@/lib/settings": { useSettings: () => ({ settings: { sportsLeagues: ["nba"] } }) },
        "@/lib/sports/favourites": {
          cachedLeagueTeams: () => [],
          fetchLeagueTeams: () => new Promise(() => {}),
          useFavourites: () => ({ teams: [] }),
        },
      });
      return <TeamPicker onClose={() => {}} />;
    },
  ],
];

for (const [name, place] of places) {
  test(`loading boxes can be seen: ${name}`, async () => {
    await withDomPage(async (dom) => {
      // React asks for these, of old browsers, when a text field takes the keys.
      Object.assign(dom.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} });
      await dom.render(place());
      const boxes = [...dom.document.querySelectorAll('[class*="bg-"]')].filter((el) =>
        BOX.test(el.className),
      );
      assert.ok(boxes.length >= 4, `${boxes.length} boxes`);
      wear(dom, "harbor");
      assert.deepEqual([...new Set(boxes.map(grey))], [`var(${BRIGHTER})`]);
      for (const [look, bigPicture] of [
        ["cool-grey", false],
        ["harbor", true],
      ] as const) {
        wear(dom, look, bigPicture);
        assert.deepEqual([...new Set(boxes.map(grey))], ["the page's own"], look);
      }
    });
  });
}

test("the brighter grey is the light end of the page's greys", async () => {
  await withDomPage(async (dom) => {
    wear(dom, "harbor");
    const value = cssValue(rules, dom.document.documentElement, BRIGHTER) ?? "";
    assert.match(value, /var\(--color-raised\) \d+%, var\(--color-ink\)/);
  });
});

test("the list of Games loads in boxes that can be seen", async () => {
  const { GameSkeleton } = load("src/views/games/game-loading.tsx");
  await withDomPage(async (dom) => {
    await dom.render(<GameSkeleton />);
    const box = dom.document.querySelector(".games-skeleton")!;
    // The page draws them in the full surface grey, its side list in the full elevated one.
    wear(dom, "harbor");
    for (const name of ["--color-surface", "--color-elevated"]) {
      assert.equal(cssValue(rules, box, name), "var(--color-raised)", name);
    }
  });
});
