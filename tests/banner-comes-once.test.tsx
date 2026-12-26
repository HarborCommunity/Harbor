import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { cardBannerAmong } from "../src/lib/hero-art-quality.ts";
import { textlessTmdbBackdrops } from "../src/lib/providers/tmdb/tmdb-images.ts";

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
async function banner(card: string) {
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
  const show = async (url: string, fallbacks: string[] = []) => {
    await act(async () =>
      root.render(<HeroBackdrop url={url} fallbacks={fallbacks} fullQuality />),
    );
    look();
  };
  await show(card);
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

test("the banner of the card is kept when TMDB offers it without words", () => {
  const offered = [tmdb("top"), tmdb("mine")];
  const card = "https://image.tmdb.org/t/p/w780/mine.jpg";
  assert.equal(cardBannerAmong(card, offered), tmdb("mine"));
  assert.equal(cardBannerAmong(tmdb("other"), offered), undefined);
  assert.equal(cardBannerAmong(undefined, offered), undefined);
});
