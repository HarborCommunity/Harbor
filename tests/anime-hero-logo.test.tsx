import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";

type Slide = { id: string; type: string; name: string; background: string; logo?: string };

const slides = (count: number): Slide[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `kitsu:${i}`,
    type: "series",
    name: `Anime ${i}`,
    background: `https://art.test/back-${i}.jpg`,
  }));
const logoOf = (i: number) => `https://art.test/logo-${i}.png`;

const noop = () => {};
const nothing = () => null;

function animeHero(logos: Record<string, string>) {
  const artFallback = evaluateModule("src/components/anime-hero-art-fallback.ts", {
    "@/lib/art-host-health": {
      isArtHostDown: () => false,
      noteArtFailure: noop,
      noteArtSuccess: noop,
    },
  });
  const known: Record<string, unknown> = {
    "./anime-hero-art-fallback": artFallback,
    "./anime-hero/use-hero-logos": { useHeroLogos: () => logos },
    "@/components/nav-arrow": {
      NavArrow: (props: { dir: string; onClick: () => void }) => (
        <button type="button" data-turn={props.dir} onClick={props.onClick} />
      ),
    },
    "@/lib/anime-awards": {
      awardSourceMeta: nothing,
      findTopAward: nothing,
      parseAwardYear: () => undefined,
    },
    "@/lib/feed": { isSaved: () => false, toggleSaved: noop },
    "@/lib/i18n": { useT: () => (text: string) => text },
    "@/lib/settings": { useSettings: () => ({ settings: {} }) },
    "@/lib/view": { useView: () => ({ openMeta: noop }) },
    "@/lib/visibility": { observe: () => noop, usePageVisible: () => false },
  };
  // Everything else on the page has no part in the logo and draws nothing.
  const quiet = new Proxy({}, { get: () => nothing, has: () => true });
  const mocks = new Proxy(known, {
    get: (all, name: string) => all[name] ?? quiet,
    has: () => true,
  });
  return evaluateModule("src/components/anime-hero.tsx", mocks).AnimeHero as React.ComponentType<{
    slides: Slide[];
    topPicks: Slide[];
  }>;
}

test("the logo of one anime does not stand over the next one", async () => {
  const list = slides(3);
  const AnimeHero = animeHero(Object.fromEntries(list.map((m, i) => [m.id, logoOf(i)])));
  await withDomPage(async ({ document, window, render, act }) => {
    await render(<AnimeHero slides={list} topPicks={[]} />);
    const shown = () => document.querySelector<HTMLImageElement>('img[alt^="Anime"]');
    const loaded = (img: HTMLImageElement) =>
      act(() => void img.dispatchEvent(new window.Event("load")));

    const first = shown();
    assert.ok(first, "the first title has a logo");
    await loaded(first);
    assert.equal(first.style.opacity, "1");

    await act(() => document.querySelector<HTMLButtonElement>('[data-turn="right"]')?.click());
    const second = shown();
    assert.ok(second);
    assert.equal(second.alt, "Anime 1");
    assert.equal(second.style.opacity, "0", "nothing shows until the new logo has arrived");
    await loaded(second);
    assert.equal(second.style.opacity, "1");
  });
});

test("a title keeps its logo on screen while a better one for it loads", async () => {
  const [only] = slides(1);
  const logos: Record<string, string> = { [only.id]: logoOf(0) };
  const AnimeHero = animeHero(logos);
  await withDomPage(async ({ document, window, render, act }) => {
    await render(<AnimeHero slides={[only]} topPicks={[]} />);
    const logo = document.querySelector<HTMLImageElement>('img[alt="Anime 0"]');
    assert.ok(logo);
    await act(() => void logo.dispatchEvent(new window.Event("load")));

    logos[only.id] = logoOf(9);
    await render(<AnimeHero slides={[{ ...only }]} topPicks={[]} />);
    const after = document.querySelector<HTMLImageElement>('img[alt="Anime 0"]');
    assert.equal(after?.getAttribute("src"), logoOf(9));
    assert.equal(after?.style.opacity, "1");
  });
});

test("the logos of the next titles are fetched before their slide comes", async () => {
  const list = slides(9);
  const AnimeHero = animeHero(Object.fromEntries(list.map((m, i) => [m.id, logoOf(i)])));
  await withDomPage(async ({ document, render, act }) => {
    await render(<AnimeHero slides={list} topPicks={[]} />);
    // Hidden elements, not `new Image()`: some hosts forbid the browser to keep the file, so
    // only an element that stays on the page saves the second download.
    const ahead = (i: number) => document.querySelector(`img[hidden][src="${logoOf(i)}"]`);
    for (const i of [1, 2, 3]) assert.ok(ahead(i), `title ${i} comes soon`);
    assert.ok(!ahead(6), "a title far away waits");

    const third = ahead(3);
    await act(() => document.querySelector<HTMLButtonElement>('[data-turn="right"]')?.click());
    assert.ok(ahead(4));
    assert.ok(ahead(3) === third, "what is loaded stays when the slides move on");
  });
});

/** The hook alone: the titles in the window, every lookup answered by hand. */
function logoLookups(list: Slide[]) {
  const asked: string[] = [];
  const answers = new Map<string, (url?: string) => void>();
  const { useHeroLogos } = evaluateModule("src/components/anime-hero/use-hero-logos.ts", {
    "@/lib/logo": {
      resolveLogo: (_key: string, m: Slide) => {
        asked.push(m.id);
        return new Promise((tell) => answers.set(m.id, tell));
      },
    },
    "@/lib/providers/anime-format": { animeArtworkKind: noop },
    "@/lib/providers/anime-hero-art-static": { staticHeroArt: async () => undefined },
    "@/lib/providers/tmdb/tmdb-image-lang": { imageLangParam: () => "en" },
  });
  const found: Record<string, string> = {};
  function Window({ from }: { from: number }) {
    const shown = React.useMemo(() => list.slice(from, from + 5), [from]);
    Object.assign(found, useHeroLogos(shown, { tmdbKey: "", fanartKey: "" }));
    return null;
  }
  return { asked, answers, found, Window };
}

test("a logo that arrives after one has paged on is kept", async () => {
  const { answers, found, Window } = logoLookups(slides(9));
  await withDomPage(async ({ render, act }) => {
    await render(<Window from={0} />);
    await render(<Window from={1} />);
    await act(() => answers.get("kitsu:2")?.(logoOf(2)));
    assert.equal(found["kitsu:2"], logoOf(2));
  });
});

test("paging on asks for the titles that were still waiting, and for none twice", async () => {
  const { asked, answers, Window } = logoLookups(slides(9));
  await withDomPage(async ({ render, act }) => {
    await render(<Window from={0} />);
    assert.deepEqual(asked, ["kitsu:0", "kitsu:1", "kitsu:2", "kitsu:3"], "four at a time");
    await render(<Window from={1} />);
    assert.deepEqual(asked.slice(4), ["kitsu:4", "kitsu:5"]);
    await act(() => answers.get("kitsu:0")?.());
    assert.equal(asked.length, 6, "the round before takes no more titles");
  });
});
