// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import * as React from "react";
import { spotlightModule, type SpotlightCalls } from "./helpers/harbor-spotlight.ts";
import { withDomPage, type DomPage } from "./helpers/module-dom.ts";

const h = React.createElement;

type Calls = SpotlightCalls;

const FULL = {
  id: "mal:52991",
  type: "series",
  name: "Frieren: Beyond Journey's End",
  poster: "poster.jpg",
  description: "An elf mage outlives her party.",
  releaseInfo: "2023",
  genres: ["Adventure", "Drama", "Fantasy"],
  imdbRating: "9.3",
};
const BARE = { id: "mal:1", type: "series", name: "Bare", poster: "poster.jpg" };

async function renderSpotlight(
  meta: Record<string, unknown>,
  run: (page: DomPage, root: HTMLElement, calls: Calls) => Promise<void>,
  wide?: string,
) {
  const calls: Calls = { opened: [], saved: [], menus: [] };
  const { HarborSpotlightCard } = spotlightModule(calls, wide);
  await withDomPage(async (page) => {
    await page.render(h(HarborSpotlightCard, { meta, style: { gridColumn: "span 3" } }));
    await page.act(async () => {
      await Promise.resolve();
    });
    const root = page.document.querySelector("[data-harbor-spotlight]") as HTMLElement;
    assert.ok(root);
    await run(page, root, calls);
  });
  return calls;
}

const inner = (root: HTMLElement) => [...root.querySelectorAll("button")];

test("a full pick: title, facts, description and both actions in one focus stop", async () => {
  await renderSpotlight(FULL, async (_page, root) => {
    const text = root.textContent ?? "";
    assert.match(text, /Frieren/);
    assert.match(text, /9\.3/);
    assert.match(text, /2023/);
    assert.match(text, /Adventure/);
    assert.match(text, /An elf mage/);
    assert.match(text, /\[Start Watching\]/);
    assert.ok(root.querySelector("[aria-label='[Save for later]']"));
    assert.notEqual(root.tagName, "BUTTON");
    assert.equal(root.getAttribute("role"), "link");
    assert.equal(root.getAttribute("data-focusable"), "true");
    assert.equal(root.getAttribute("tabindex"), "0");
    assert.equal(inner(root).length, 2);
    for (const button of inner(root)) {
      assert.equal(button.getAttribute("tabindex"), "-1");
      assert.equal(button.hasAttribute("data-tv-skip"), true);
    }
  });
});

test("a bare pick: no empty description, no genres, no undefined, the poster stands in", async () => {
  await renderSpotlight(BARE, async (_page, root) => {
    assert.equal(!!root.querySelector("[data-spotlight-description]"), false);
    assert.doesNotMatch(root.textContent ?? "", /Adventure|undefined|null/);
    assert.doesNotMatch(root.innerHTML, /undefined/);
    assert.ok(root.querySelector("img[data-spotlight-poster]"), "sharp poster at the start");
    assert.ok(root.querySelector("img[data-spotlight-blur]"), "blurred poster behind");
    assert.match(root.textContent ?? "", /Bare/);
  });
});

test("an AniList Trending item: its banner, its description, no genres and no gaps", async () => {
  const anilist = {
    id: "anilist:171627",
    type: "movie",
    name: "Chainsaw Man – The Movie: Reze Arc",
    poster: "poster.jpg",
    background: "banner.jpg",
    description: "Denji meets Reze.",
    releaseInfo: "2025",
    imdbRating: "9.0",
  };
  await renderSpotlight(
    anilist,
    async (page, root) => {
      const wide = root.querySelector("img[data-spotlight-wide]") as HTMLImageElement;
      assert.equal(wide.getAttribute("src"), "banner.jpg");
      await page.act(() => {
        wide.dispatchEvent(new page.window.Event("load"));
      });
      assert.equal(!!root.querySelector("img[data-spotlight-poster]"), false);
      assert.ok(root.querySelector("[data-spotlight-description]"));
      // Score and year only: nothing empty where the genres would be.
      assert.equal(root.querySelector("[data-poster-facts]")?.textContent, "9.0 2025");
      assert.doesNotMatch(root.innerHTML, /undefined/);
    },
    "banner.jpg",
  );
});

test("the wide picture replaces the stand-in once it has loaded", async () => {
  await renderSpotlight(
    FULL,
    async (page, root) => {
      const wide = root.querySelector("img[data-spotlight-wide]") as HTMLImageElement;
      assert.ok(wide);
      assert.equal(wide.getAttribute("src"), "wide.jpg");
      assert.ok(root.querySelector("img[data-spotlight-poster]"), "kept while loading");
      await page.act(() => {
        wide.dispatchEvent(new page.window.Event("load"));
      });
      assert.equal(!!root.querySelector("img[data-spotlight-poster]"), false);
    },
    "wide.jpg",
  );
});

test("Enter on a focused Save button is the button's own: it saves and does not open", async () => {
  await renderSpotlight(FULL, async (page, root, seen) => {
    const save = root.querySelector("[aria-label='[Save for later]']") as HTMLButtonElement;
    save.focus();
    const enter = new page.window.KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    await page.act(() => {
      save.dispatchEvent(enter);
    });
    assert.equal(seen.opened.length, 0);
    // The browser presses a focused button on Enter unless a handler cancelled the key.
    assert.equal(enter.defaultPrevented, false);
    await page.act(() => save.click());
    assert.deepEqual(seen.saved, [FULL.id]);
    assert.equal(seen.opened.length, 0);
  });
});

test("Enter and Start watching open the pick once each, Save only saves", async () => {
  const calls = await renderSpotlight(FULL, async (page, root, seen) => {
    await page.act(() => {
      root.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    assert.equal(seen.opened.length, 1);
    const [start, save] = inner(root);
    await page.act(() => start.click());
    assert.equal(seen.opened.length, 2);
    await page.act(() => save.click());
    assert.equal(seen.opened.length, 2);
    assert.deepEqual(seen.saved, [FULL.id]);
    assert.ok(root.querySelector("[aria-label='[Remove from saved]']"), "shows it is saved");
    await page.act(() => root.click());
    assert.equal(seen.opened.length, 3);
    root.dispatchEvent(new page.window.MouseEvent("contextmenu", { bubbles: true }));
    assert.equal(seen.menus.length, 1);
  });
  // Anime picks open their exact entry, as a poster card does.
  assert.deepEqual(calls.opened[0], [FULL, { exact: true }]);
});
