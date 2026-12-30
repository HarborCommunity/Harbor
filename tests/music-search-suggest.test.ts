import assert from "node:assert/strict";
import test from "node:test";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { hookHarness } from "./helpers/hook-harness.ts";

test("a playlist suggestion shows its title, curator and cover and opens the original item", () => {
  const menu = hookHarness("src/components/music/music-search-suggest.tsx", "MusicSearchSuggest", {
    "react/jsx-runtime": jsx,
    "@/components/icons/music-icons": { Music2: () => null, ListMusic: () => null },
    "@/lib/music/catalog": {},
    "@/lib/music/artist-authority": {},
    "@/lib/music/search-artists": {},
    "@/lib/music/search-normalize": {},
    "@/lib/music/search-ranking": {},
    "@/lib/i18n": { useT: () => (key: string) => key },
    "./music-billboard-rank": {},
    "./music-search-audience": {},
  });
  const item = {
    kind: "playlist",
    name: "Malice Mizer [FULL DISCOGRAPHY]",
    subtitle: "marisscoo",
    artwork: ["cover.jpg"],
    connectorId: "soundcloud",
    id: "70",
  };
  let picked: unknown;
  const tree = menu.render({
    groups: [{ key: "playlists", label: "music.search.playlists", items: [item] }],
    activeIndex: -1,
    onPick: (selected: unknown) => (picked = selected),
  });
  const html = renderToStaticMarkup(tree);
  assert.ok(html.includes(item.name));
  assert.ok(html.includes(item.subtitle));
  assert.ok(html.includes(item.artwork[0]));
  const option = tree.props.children[0].props.children[1][0];
  option.props.onClick();
  assert.equal(picked, item);
});
