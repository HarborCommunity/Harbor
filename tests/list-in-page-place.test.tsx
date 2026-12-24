import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { evaluateModule, quietImports, withDomPage, type DomPage } from "./helpers/module-dom";
import { scrollMemory } from "./helpers/scroll-page";

// While it is loaded the library looks whether there is a page, and only then works before the paint.
let reactVirtual = {};
await withDomPage(async () => void (reactVirtual = await import("@tanstack/react-virtual")));

type Scroller = React.RefObject<HTMLElement | null>;
type Lists = Record<string, (scrollRef: Scroller) => React.ReactNode>;

class NoResize {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** The lists of the app that draw only what is in sight, with the real virtualizer in them. */
function listsOf({ window }: DomPage): Lists {
  Object.assign(window, { ResizeObserver: NoResize });
  Object.assign(globalThis, {
    ResizeObserver: NoResize,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
  });
  const virtual = { "@tanstack/react-virtual": reactVirtual };
  const known = {
    ...virtual,
    "@/lib/visibility": { observeWithin: () => () => {} },
    "@/lib/page-virtualizer": evaluateModule("src/lib/page-virtualizer.ts", virtual),
  };
  const { VirtualGrid } = evaluateModule("src/components/virtual-grid.tsx", known);
  const { MusicVirtualTrackList } = evaluateModule(
    "src/components/music/music-virtual-track-list.tsx",
    known,
  );
  const { ChapterList } = evaluateModule(
    "src/views/manga/manga-detail/chapter-list.tsx",
    quietImports({
      ...known,
      "@/lib/i18n": { t: (text: string) => text, useT: () => (text: string) => text },
      "@/lib/manga/chapter-identity": { chapterGroupKey: ({ id }: { id: string }) => id },
      "@/lib/manga/sources": { listMangaSources: () => [], activeMangaSourceId: () => "" },
      "@/lib/manga-progress": {
        useMangaProgressEntry: () => null,
        useReadMangaChapterIds: () => new Set(),
      },
    }),
  );
  const items = Array.from({ length: 400 }, (_, i) => `title ${i}`);
  const chapters = items.map((id, i) => ({ id, chapter: String(i + 1), title: id }));
  window.localStorage.setItem("harbor.manga.chapterview", "list");
  Object.assign(globalThis, { localStorage: window.localStorage });
  return {
    "the posters of My Library": (scrollRef) => (
      <VirtualGrid items={items} scrollRef={scrollRef} renderItem={(name: string) => name} />
    ),
    "the tracks of a playlist": () => (
      <MusicVirtualTrackList keys={items} compact={false} renderRow={(i: number) => items[i]} />
    ),
    "the chapters of a manga": (scrollRef) => (
      <ChapterList chapters={chapters} langs={[]} selectedLang="en" scrollRoot={scrollRef} />
    ),
  };
}

for (const name of [
  "the posters of My Library",
  "the tracks of a playlist",
  "the chapters of a manga",
]) {
  for (const [when, late] of [
    ["is there at once", false],
    ["comes after the page", true],
  ] as const) {
    test(`Back finds the place in ${name} when the list ${when}`, () =>
      withDomPage(async (page) => {
        const { useScrollMemory, scrollTo } = scrollMemory(page.window);
        const list = listsOf(page)[name];
        let again = () => {};
        const View = () => {
          const scrollRef = React.useRef<HTMLElement>(null);
          const [shown, setShown] = React.useState(!late);
          const [, draw] = React.useReducer((n: number) => n + 1, 0);
          again = () => {
            setShown(true);
            draw();
          };
          useScrollMemory("page", scrollRef);
          return <main ref={scrollRef}>{shown && list(scrollRef)}</main>;
        };
        const main = () => page.document.querySelector("main")!;
        await page.render(<View />);
        await page.act(() => again());
        assert.equal(main().scrollTop, 0);
        scrollTo(main(), 1500);
        await page.render(<p>a title</p>);
        await page.render(<View />);
        // The page is drawn again for many reasons, and the list with it.
        await page.act(() => again());
        assert.equal(main().scrollTop, 1500);
      }));
  }
}
