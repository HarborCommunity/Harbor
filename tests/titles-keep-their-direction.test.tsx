import assert from "node:assert/strict";
import test from "node:test";
import { act } from "./helpers/picker-dom.tsx";
import { settle } from "./helpers/window-keys.tsx";
import { openHarbor } from "./helpers/harbor-page.tsx";

globalThis.fetch = () => new Promise(() => {});

const { WatchlistCard } = await import("@/views/library/watchlist-card");
const { PickCard } = await import("@/components/pick-card");
const { HarborRankCard } = await import("@/themes/harbor/harbor-rank-card");
const { HarborSpotlightCard } = await import("@/themes/harbor/harbor-spotlight-card");
const { AnimeHero } = await import("@/components/anime-hero");

const { ContextMenuProvider } = await import("@/lib/context-menu");

const NAME = "Who the Hell Is Hamish?";
const STORY = "Four surfers follow a man who took their money...";
const film = {
  id: "tt10000001",
  type: "series" as const,
  name: NAME,
  description: STORY,
  poster: "https://pictures.example/p.jpg",
  background: "https://pictures.example/b.jpg",
};

for (const [what, part] of [
  ["a saved title", <WatchlistCard meta={film} />],
  ["a poster", <PickCard meta={film} />],
  ["a numbered poster", <HarborRankCard meta={film} place={1} />],
  ["the large card", <HarborSpotlightCard meta={film} />],
  [
    "the big picture on Anime",
    <AnimeHero slides={[film]} topPicks={null} trendingSource={() => null} />,
  ],
] as const)
  test(`${what} keeps the direction of its words and the side of the page`, async () => {
    const page = await openHarbor(<ContextMenuProvider>{part}</ContextMenuProvider>, () => {
      localStorage.clear();
      const theme = { preset: "harbor" };
      localStorage.setItem("harbor.settings.shared", JSON.stringify({ theme }));
    });
    try {
      await settle();
      await act(() => {});
      const words = [...document.querySelectorAll("p, h1, h2, span")].filter((e) =>
        [NAME, STORY].includes(e.textContent!.trim()),
      );
      assert.ok(words.length > 0);
      const lost = words.filter((e) => !e.closest("[dir='auto']")).map((e) => e.outerHTML);
      assert.deepEqual(lost, []);
      // The words decide where the line begins and ends, the page decides on which side it stands:
      // "rtl:" counts for a line of Arabic letters in an English Harbor as well.
      const own = words.filter((e) => e.matches("p, h1, h2"));
      const jumps = own.filter((e) => !e.classList.contains("[text-align:-webkit-match-parent]"));
      assert.deepEqual(
        jumps.map((e) => e.outerHTML),
        [],
      );
    } finally {
      await page.unmount();
    }
  });
