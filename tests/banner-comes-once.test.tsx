import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { cardBannerAmong } from "../src/lib/hero-art-quality.ts";
import { largeBannersFirst, textlessTmdbBackdrops } from "../src/lib/providers/tmdb/tmdb-images.ts";

const dom = new JSDOM("<main></main>", { url: "http://localhost/" });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  IS_REACT_ACT_ENVIRONMENT: true,
});
const { HeroBackdrop } = await import("../src/components/hero-backdrop.tsx");

const tmdb = (name: string) => `https://image.tmdb.org/t/p/original/${name}.jpg`;
const other = (name: string) => `https://art.test/${name}.jpg`;
const LARGE = [3840, 2160];
const SMALL = [1280, 720];

/** The title page's banner: `seen` names every picture that was ever shown, in its order. */
async function banner(card: string, title?: string) {
  const main = dom.window.document.querySelector("main")!;
  const root = createRoot(main);
  const seen: string[] = [];
  const name = (img: Element) => /([a-z0-9]+)\.jpg/.exec(img.getAttribute("src")!)![1];
  const look = () => {
    for (const img of main.querySelectorAll("img.opacity-100"))
      if (!seen.includes(name(img))) seen.push(name(img));
  };
  const find = (part: string) =>
    [...main.querySelectorAll<HTMLImageElement>("img:not(.blur-2xl)")].find((img) =>
      img.src.includes(part),
    );
  const show = async (
    url: string,
    fallbacks: string[] = [],
    keepFirstOf?: string,
    asked?: boolean,
  ) => {
    await act(async () =>
      root.render(
        <HeroBackdrop
          url={url}
          fallbacks={fallbacks}
          keepFirstOf={keepFirstOf}
          asked={asked}
          fullQuality
        />,
      ),
    );
    look();
  };
  await show(card, [], title);
  return {
    seen,
    show,
    asks: (part: string) => find(part) !== undefined,
    visible: (part: string) => find(part)?.classList.contains("opacity-100") ?? false,
    load: async (part: string, [width, height]: number[]) => {
      const img = find(part);
      assert.ok(img, `${part} is not asked for`);
      Object.defineProperties(img, {
        naturalWidth: { value: width },
        naturalHeight: { value: height },
      });
      await act(async () => img.dispatchEvent(new dom.window.Event("load")));
      look();
    },
    refuse: async (part: string) => {
      await act(async () => find(part)!.dispatchEvent(new dom.window.Event("error")));
      look();
    },
    close: () => act(async () => root.unmount()),
  };
}

test("banners that are too small are passed over without being shown", async () => {
  const page = await banner(other("card"));
  await page.load("card", LARGE);
  const offered = ["tiny1", "tiny2", "sharp"].map(other);
  await page.show(offered[0], offered);
  await page.load("tiny1", SMALL);
  await page.load("tiny2", SMALL);
  await page.load("sharp", LARGE);
  assert.deepEqual(page.seen, ["card", "sharp"]);
  await page.close();
});

test("the banner of the card stays when nothing better can be had", async () => {
  const page = await banner(other("kept"));
  await page.load("kept", LARGE);
  const offered = ["tiny3", "gone"].map(other);
  await page.show(offered[0], offered);
  await page.load("tiny3", SMALL);
  await page.refuse("gone");
  assert.deepEqual(page.seen, ["kept"]);
  assert.ok(page.visible("kept"));
  await page.close();
});

test("a good banner stays when TMDB answers late, and goes when somebody picks another", async () => {
  const page = await banner(tmdb("early"), "one");
  await page.load("w1280/early", SMALL);
  await page.load("original/early", LARGE);
  await page.show(tmdb("late"), [tmdb("late")], "one");
  assert.ok(!page.asks("late"));
  await page.show(tmdb("picked"), [tmdb("picked")]);
  await page.load("w1280/picked", SMALL);
  await page.show(tmdb("late"), [tmdb("late")], "one");
  await page.load("w1280/late", SMALL);
  assert.deepEqual(page.seen, ["early", "picked", "late"], "taking the pick back works as well");
  await page.close();
});

test("a banner found too small stays away, also when its quick copy comes after", async () => {
  const page = await banner(other("solid"));
  await page.load("solid", LARGE);
  await page.show(tmdb("poor"), [tmdb("poor")]);
  await page.load("original/poor", SMALL);
  await page.load("w1280/poor", SMALL);
  assert.deepEqual(page.seen, ["solid"]);
  await page.close();
});

test("a banner that somebody picked is shown, also a small one", async () => {
  const page = await banner(other("before"), "one");
  await page.load("before", LARGE);
  await page.show(other("wanted"), [other("wanted")], undefined, true);
  await page.load("wanted", SMALL);
  assert.deepEqual(page.seen, ["before", "wanted"]);
  await page.close();
});

test("the first banner still gets sharp when the one offered instead cannot be had", async () => {
  const page = await banner(tmdb("stays"));
  await page.load("w1280/stays", SMALL);
  await page.show(tmdb("nowhere"), [tmdb("nowhere")]);
  await page.refuse("original/nowhere");
  await page.load("original/stays", LARGE);
  assert.ok(page.visible("original/stays"));
  assert.deepEqual(page.seen, ["stays"]);
  await page.close();
});

test("another title on the same page brings its own banner", async () => {
  const page = await banner(tmdb("one"), "one");
  await page.load("original/one", LARGE);
  await page.show(tmdb("two"), [], "two");
  await page.load("w1280/two", SMALL);
  assert.deepEqual(page.seen, ["one", "two"]);
  await page.close();
});

test("rotating banners goes on past a good first one", async () => {
  const main = dom.window.document.querySelector("main")!;
  const root = createRoot(main);
  const pool = ["round1", "round2"].map(other);
  const turn = (index: number) =>
    act(async () =>
      root.render(<HeroBackdrop url={pool[index]} keepFirstOf="one" cycling fullQuality />),
    );
  await turn(0);
  const first = main.querySelector("img")!;
  Object.defineProperties(first, { naturalWidth: { value: 1920 }, naturalHeight: { value: 1080 } });
  await act(async () => first.dispatchEvent(new dom.window.Event("load")));
  await turn(1);
  assert.equal(main.querySelectorAll('img[src*="round2"]').length, 1);
  await act(async () => root.unmount());
});

test("a small banner is still shown when there is no other", async () => {
  const page = await banner(other("lost"));
  await page.refuse("lost");
  await page.show(other("tiny4"), [other("tiny4")]);
  await page.load("tiny4", SMALL);
  assert.deepEqual(page.seen, ["tiny4"]);
  await page.close();
});

test("a new banner comes with its quick copy and is not exchanged again", async () => {
  const page = await banner(tmdb("first"));
  await page.load("w1280/first", SMALL);
  await page.show(tmdb("second"), [tmdb("second"), tmdb("third")]);
  assert.ok(!page.asks("original/first"), "the large picture nobody will see is not loaded on");
  assert.ok(page.visible("w1280/first"), "the first one stays until the second is there");
  await page.load("w1280/second", SMALL);
  assert.ok(page.visible("w1280/second"), "the quick copy is enough to change");
  await page.load("original/second", SMALL);
  assert.ok(!page.asks("third"));
  assert.deepEqual(page.seen, ["first", "second"]);
  await page.close();
  const again = await banner(tmdb("first"));
  await again.show(tmdb("second"), [tmdb("second"), tmdb("third")]);
  assert.ok(again.asks("second"), "the next visit brings the same one");
  await again.close();
});

test("TMDB's own sizes decide which banner comes first", () => {
  const entry = (
    file_path: string,
    width?: number,
    height?: number,
    iso: string | null = null,
  ) => ({
    file_path,
    width,
    height,
    iso_639_1: iso,
  });
  const offered = [
    entry("/tiny.jpg", 1280, 720),
    entry("/words.jpg", 3840, 2160, "en"),
    entry("/large.jpg", 3840, 2160),
    entry("/unknown.jpg"),
    entry("/usual.jpg", 1920, 1080),
  ];
  const order = (usual?: string) => textlessTmdbBackdrops(offered, usual).map((e) => e.file_path);
  assert.deepEqual(order(), ["/large.jpg", "/unknown.jpg", "/usual.jpg", "/tiny.jpg"]);
  assert.deepEqual(order("/usual.jpg"), ["/usual.jpg", "/large.jpg", "/unknown.jpg", "/tiny.jpg"]);
  assert.equal(order("/tiny.jpg")[0], "/large.jpg", "a small one is not put first");
});

test("where every banner has words on it the small ones come last, too", () => {
  const offered = [
    { file_path: "/tiny.jpg", width: 1280, height: 720 },
    { file_path: "/large.jpg", width: 3840, height: 2160 },
    { file_path: "/unknown.jpg" },
  ];
  const order = largeBannersFirst(offered).map((e) => e.file_path);
  assert.deepEqual(order, ["/large.jpg", "/unknown.jpg", "/tiny.jpg"]);
});

test("the banner of the card is kept when TMDB offers it without words", () => {
  const offered = [tmdb("top"), tmdb("mine")];
  const card = "https://image.tmdb.org/t/p/w780/mine.jpg";
  assert.equal(cardBannerAmong(card, offered), tmdb("mine"));
  assert.equal(cardBannerAmong(tmdb("other"), offered), undefined);
  assert.equal(cardBannerAmong(undefined, offered), undefined);
});
