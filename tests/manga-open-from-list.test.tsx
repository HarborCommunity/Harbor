import test from "node:test";
import assert from "node:assert/strict";
import type * as React from "react";
import type { MangaSummary } from "../src/lib/manga/types";
import * as relevance from "../src/lib/manga/search-relevance.ts";
import * as titles from "../src/lib/manga/title.ts";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom";

type Search = (query: string) => Promise<MangaSummary[]>;
type Sources = { library?: Search; everywhere?: Search };

const manga = (id: string, title: string): MangaSummary => ({ id, title });
const listed = (title: string) => manga(`anilist:${title}`, title);
const holds =
  (...items: MangaSummary[]): Search =>
  async (query) =>
    items.filter((item) => item.title.toLowerCase().includes(query.toLowerCase()));
/** A source that knows other names of a title than the one it lists. */
const answers =
  (...items: MangaSummary[]): Search =>
  async () =>
    items;
const none: Search = async () => [];

/** Search in Harbor's words: the bare one of a Suwayomi server only knows what is in its library. */
const api = ({ library = none, everywhere = none }: Sources) => ({
  searchManga: library,
  searchMangaEverywhere: everywhere,
});
const finder = (sources: Sources) =>
  evaluateModule("src/lib/manga/open-resolve.ts", {
    "@/lib/manga/api": api(sources),
    "@/lib/manga/sources/aggregate": { streamAll: async () => [] },
    "@/lib/manga/search-relevance": relevance,
    "@/lib/manga/title": titles,
  });

/** The part that looks a title up, on the page `path` says. */
const lookup = (path: () => string, sources: Sources) =>
  evaluateModule("src/lib/manga/use-manga-lookup.ts", {
    "@/lib/view": { useView: () => ({ topPath: path() }) },
    "@/lib/manga/open-resolve": finder(sources),
  });
const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const find = async (title: string, sources: Sources) =>
  (await finder(sources).findMangaByTitle(title))?.id;

test("a manga opens, also when it is not in the library of the server", async () => {
  const everywhere = holds(manga("7~99", "Akane-banashi"));
  assert.equal(await find("Akane-banashi", { everywhere }), "7~99");
});

test("the title itself goes before one that only sounds like it", async () => {
  const library = holds(manga("7~1", "Boruto: Naruto Next Generations"));
  const everywhere = holds(manga("7~3", "Naruto Gaiden"), manga("7~2", "Naruto"));
  assert.equal(await find("Naruto", { library, everywhere }), "7~2");
});

test("a source that lists a title under another name still opens it", async () => {
  const both = answers(manga("html~1", "Yakusoku no Neverland"));
  assert.equal(await find("The Promised Neverland", { library: both, everywhere: both }), "html~1");
});

for (const [title, other] of [
  ["Akane-banashi", "One Piece"],
  ["Monster", "Monster Musume"],
  ["Berserk", "Berserk of Gluttony"],
  ["Real", "The Unreal Girl"],
  ["Naruto", "Boruto: Naruto Next Generations"],
])
  test(`an extension that only has "${other}" does not have "${title}"`, async () => {
    const everywhere = answers(manga("7~5", other));
    assert.equal(await find(title, { everywhere }), undefined);
  });

test("a server that does not answer is no match and no error", async () => {
  const broken: Search = async () => {
    throw new Error("offline");
  };
  assert.equal(await find("Akane-banashi", { library: broken, everywhere: broken }), undefined);
});

test("a colored edition is the same manga", async () => {
  const everywhere = answers(manga("7~5", "Naruto (Official Colored)"));
  assert.equal(await find("Naruto", { everywhere }), "7~5");
});

test("a source that stumbles over the signs in a title is asked for its words", async () => {
  const library: Search = async (query) =>
    query === "Oshi no Ko" ? [manga("html~4", "Oshi no Ko")] : [];
  assert.equal((await finder({ library }).findMangaByTitle("[Oshi no Ko]")).id, "html~4");
});

test("Top Manga and related works find a manga outside the library, and only from there", () =>
  withDomPage(async (page) => {
    const opened: string[] = [];
    let answer = () => {};
    const everywhere: Search = (query) =>
      new Promise((resolve) => {
        answer = () => resolve(query === "Akane-banashi" ? [manga("7~99", query)] : []);
      });
    const known = {
      "@/lib/i18n": { useT: () => (text: string) => text, t: (text: string) => text },
      "@/lib/manga/sources": { hasAnyMangaSource: () => true },
      "@/lib/manga/use-manga-lookup": lookup(() => "manga", { everywhere }),
    };
    const { TopMangaRow } = evaluateModule(
      "src/views/manga/top-manga-row.tsx",
      quietImports(known),
    );
    const { MangaUpdatesSection } = evaluateModule(
      "src/views/manga/mangaupdates-info.tsx",
      quietImports(known),
    );
    const item = listed("Akane-banashi");
    const lists = { categories: [], genres: [], authors: [], publishers: [], altTitles: [] };
    const info = {
      ...lists,
      related: [{ title: item.title, relation: "Sequel" }],
      recommendations: [],
    };
    const onOpenManga = (id: string) => opened.push(id);
    let count = 0;
    const parts = [
      <TopMangaRow item={item} collection={{ badge: "Best" }} rank={1} onOpenManga={onOpenManga} />,
      <MangaUpdatesSection info={info} onOpenManga={onOpenManga} />,
    ];
    const click = async (part: React.ReactElement) => {
      await page.render(<div key={count++}>{part}</div>);
      const buttons = () => [...page.document.querySelectorAll<HTMLButtonElement>("button")];
      const row = () => buttons().find((button) => button.textContent!.includes(item.title));
      // The related works are in the part of the page that opens with a click.
      const more = page.document.querySelector<HTMLElement>("[aria-expanded=false]");
      if (more) await page.act(() => more.click());
      await page.act(async () => {
        row()!.click();
        await wait();
      });
    };
    const answers = () =>
      page.act(async () => {
        answer();
        await wait();
      });
    for (const part of parts) {
      await click(part);
      await answers();
    }
    assert.deepEqual(opened, ["7~99", "7~99"]);
    for (const part of parts) {
      await click(part);
      await page.render(<p />);
      await answers();
    }
    assert.equal(opened.length, 2, "whoever has gone on, to a chapter for example, stays there");
  }));

test("Read the Manga on the Anime page opens a manga outside the library, and only from there", () =>
  withDomPage(async (page) => {
    const opened: (string | undefined)[] = [];
    let answer: (hits: MangaSummary[]) => void = () => {};
    let asked = 0;
    let topPath = "anime";
    const { HeroMangaAdaptation } = evaluateModule(
      "src/components/anime-hero/hero-manga-adaptation.tsx",
      quietImports({
        "@/lib/i18n": { useT: () => (text: string) => text },
        "@/lib/view": {
          useView: () => ({ topPath, openManga: (id?: string) => opened.push(id), openEBook() {} }),
        },
        "@/lib/manga/anime-adaptation": {
          resolveAnimeSourceReading: async (_id: string, _mal: number, title: string) => ({
            kind: "manga",
            node: { title },
          }),
        },
        "@/lib/manga/use-manga-lookup": lookup(() => topPath, {
          everywhere: () => {
            asked++;
            return new Promise((resolve) => (answer = resolve));
          },
        }),
      }),
    );
    const show = (name: string) => page.render(<HeroMangaAdaptation meta={{ id: name, name }} />);
    const button = () => page.document.querySelector("button")!;
    const click = () =>
      page.act(async () => {
        button().click();
        await wait();
      });
    const answers = (hits: MangaSummary[]) =>
      page.act(async () => {
        answer(hits);
        await wait();
      });
    await show("One");
    await click();
    assert.match(button().textContent!, /Searching…/);
    await click();
    assert.equal(asked, 1, "one search at a time");
    // The picture goes on to the next title by itself, which takes nothing back.
    await show("Two");
    assert.doesNotMatch(button().textContent!, /Searching…/);
    await answers([manga("7~1", "One")]);
    assert.deepEqual(opened, ["7~1"]);

    await click();
    topPath = "movies";
    await show("Two");
    await answers([manga("7~2", "Two")]);
    assert.deepEqual(opened, ["7~1"], "somebody has gone to another page");
    assert.doesNotMatch(button().textContent!, /Searching…/, "and the search is over");

    topPath = "anime";
    await show("Two");
    await click();
    await page.render(<p />);
    await answers([manga("7~2", "Two")]);
    assert.deepEqual(opened, ["7~1"], "the page is closed");
  }));
