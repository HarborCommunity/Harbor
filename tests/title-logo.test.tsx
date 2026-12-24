import assert from "node:assert/strict";
import test from "node:test";
import { withDomPage } from "./helpers/module-dom.ts";
import { titleLogoParts } from "./helpers/title-logo.ts";
import * as looks from "../src/lib/logo-look.ts";

type Settled = { src: string; look: looks.LogoLook | null };

const look = (part: Partial<looks.LogoLook> = {}): looks.LogoLook => ({
  width: 800,
  height: 310,
  left: 0,
  right: 1,
  top: 0,
  bottom: 1,
  ...part,
});

/** The logo with what is known of each picture; `answer` is the measuring that is still running. */
const withMemory = (memory: Parameters<typeof titleLogoParts>[0]) =>
  titleLogoParts(memory)["@/components/title-logo"];

function open(known: Record<string, Settled>, answer?: Promise<Settled>) {
  const asked: string[] = [];
  const { TitleLogo } = withMemory({
    peekLogo: (src: string) => known[src],
    settleLogo: (src: string) => {
      asked.push(src);
      return answer ?? Promise.resolve(known[src]);
    },
  });
  return { TitleLogo, asked };
}

/** jsdom draws nothing: the page hands out the size and calls back like a browser before it paints. */
function withPlaces(
  window: Window & typeof globalThis,
  size: { width: number; height: number },
  css: { objectPosition: string } = { objectPosition: "0% 50%" },
) {
  const watched = new Map<Element, () => void>();
  (globalThis as Record<string, unknown>).ResizeObserver = class {
    constructor(private readonly run: () => void) {}
    observe(el: Element) {
      watched.set(el, this.run);
    }
    disconnect() {}
  };
  Object.assign(globalThis, {
    getComputedStyle: () => ({ ...box, objectPosition: css.objectPosition }),
  });
  Object.defineProperty(window.HTMLElement.prototype, "offsetWidth", { get: () => size.width });
  Object.defineProperty(window.HTMLElement.prototype, "offsetHeight", { get: () => size.height });
  return () => watched.forEach((run) => run());
}
const load = (window: Window & typeof globalThis) =>
  void window.document.querySelector("img")!.dispatchEvent(new window.Event("load"));
const placed = (document: Document) => {
  const img = document.querySelector("img")!;
  if (img.dataset.logoPlaced === undefined) return null;
  return ["shift", "scale", "from"].map((name) => img.style.getPropertyValue(`--logo-${name}`));
};
const box = { maxWidth: "440px", maxHeight: "124px" };

test("a logo waits unseen until its place is known, then says once that it is there", async () => {
  let answer: (settled: Settled) => void = () => {};
  const measuring = new Promise<Settled>((done) => (answer = done));
  const { TitleLogo, asked } = open({}, measuring);
  await withDomPage(async ({ document, window, render, act }) => {
    withPlaces(window, { width: 320, height: 124 });
    let there = 0;
    await render(<TitleLogo src="a" alt="A" onLoad={() => there++} />);
    const img = document.querySelector("img")!;
    assert.deepEqual(asked, [], "nothing is measured before the picture itself is there");
    await act(() => void img.dispatchEvent(new window.Event("load")));
    assert.deepEqual(asked, ["a"]);
    assert.equal(img.style.visibility, "hidden");
    assert.equal(there, 0);
    await act(() => answer({ src: "a", look: look() }));
    assert.equal(img.style.visibility, "");
    assert.equal(there, 1);
  });
});

test("a measure that takes too long does not keep the logo away", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { TitleLogo } = open({}, new Promise<Settled>(() => {}));
  await withDomPage(async ({ document, window, render, act }) => {
    withPlaces(window, { width: 320, height: 124 });
    let there = 0;
    await render(<TitleLogo src="a" alt="A" onLoad={() => there++} />);
    const img = document.querySelector("img")!;
    await act(() => void img.dispatchEvent(new window.Event("load")));
    await act(() => t.mock.timers.tick(1500));
    assert.equal(img.style.visibility, "");
    assert.equal(there, 1);
  });
});

test("the drawing is put on the edge, and one that sits right is left alone", async () => {
  const { TitleLogo } = open({
    middle: { src: "middle", look: look({ left: 0.25, right: 0.75 }) },
    fine: { src: "fine", look: look({ left: 0.0125, right: 0.9875 }) },
  });
  await withDomPage(async ({ document, window, render, act }) => {
    const paint = withPlaces(window, { width: 320, height: 124 });
    const drawn = async (src: string) => {
      await render(<TitleLogo key={src} src={src} alt="" />);
      await act(() => load(window));
      paint();
      return placed(document);
    };
    assert.deepEqual(await drawn("middle"), ["-25%", "1", "0% 50%"]);
    assert.equal(await drawn("fine"), null);
  });
});

test("it follows the side its place is on, and stays in the middle where the place is centered", async () => {
  const { TitleLogo } = open({ m: { src: "m", look: look({ left: 0.2, right: 0.7 }) } });
  await withDomPage(async ({ document, window, render, act }) => {
    const css = { objectPosition: "" };
    const paint = withPlaces(window, { width: 320, height: 124 }, css);
    const shift = async (objectPosition: string) => {
      css.objectPosition = objectPosition;
      await render(<TitleLogo key={objectPosition} src="m" alt="" />);
      await act(() => load(window));
      paint();
      return placed(document);
    };
    assert.deepEqual(await shift("100% 50%"), ["30%", "1", "100% 50%"]);
    assert.equal(await shift("50% 50%"), null);
  });
});

test("a logo that cannot be read is repaired, in its own color where it has one", async () => {
  const { TitleLogo } = open({
    blue: { src: "blue", look: look({ repair: 1.9 }) },
    black: { src: "black", look: look({ repair: "white" }) },
    fine: { src: "fine", look: look() },
  });
  await withDomPage(async ({ document, window, render, act }) => {
    withPlaces(window, { width: 320, height: 124 });
    const repair = async (src: string) => {
      await render(<TitleLogo src={src} alt="" />);
      await act(() => load(window));
      const img = document.querySelector("img")!;
      return [img.dataset.logoRepair, img.style.getPropertyValue("--logo-lighter")];
    };
    assert.deepEqual(await repair("blue"), ["lighter", "1.9"]);
    assert.deepEqual(await repair("black"), ["white", ""]);
    assert.deepEqual(await repair("fine"), [undefined, ""]);
  });
});

test("the next logo is shown when it reads and the first does not, or the first again if it is gone", async () => {
  const { TitleLogo } = open({ dark: { src: "light", look: look() } });
  await withDomPage(async ({ document, window, render, act }) => {
    withPlaces(window, { width: 320, height: 124 });
    let there = 0;
    let failed = 0;
    await render(<TitleLogo src="dark" alt="" onLoad={() => there++} onError={() => failed++} />);
    const img = document.querySelector("img")!;
    assert.equal(img.getAttribute("src"), "light");
    await act(() => void img.dispatchEvent(new window.Event("error")));
    assert.equal(img.getAttribute("src"), "dark");
    assert.equal(failed, 0);
    await act(() => void img.dispatchEvent(new window.Event("load")));
    assert.equal(there, 1);
    await act(() => void img.dispatchEvent(new window.Event("error")));
    assert.equal(failed, 1);
  });
});

test("a flat logo grows inside its place, but not where something stands beside it", async () => {
  const flat = { src: "flat", look: look({ top: 0.45, bottom: 0.55 }) };
  const { TitleLogo } = open({ flat });
  await withDomPage(async ({ document, window, render, act }) => {
    const paint = withPlaces(window, { width: 320, height: 124 });
    await render(<TitleLogo src="flat" alt="" />);
    await act(() => load(window));
    paint();
    assert.equal(placed(document)?.[1], "1.375");
    await render(<TitleLogo src="flat" alt="" grow={false} />);
    await act(() => load(window));
    paint();
    assert.equal(placed(document), null);
  });
});

test("only a light theme's own ground asks for no repair", async () => {
  const grounds: boolean[] = [];
  const { TitleLogo } = withMemory({
    peekLogo: (src: string, onDark: boolean) => (grounds.push(onDark), { src, look: look() }),
  });
  await withDomPage(async ({ document, window, render }) => {
    withPlaces(window, { width: 320, height: 124 });
    await render(<TitleLogo key={1} src="a" alt="" />);
    document.documentElement.dataset.themeMode = "light";
    await render(<TitleLogo key={2} src="a" alt="" />);
    await render(<TitleLogo key={3} src="a" alt="" onDark />);
    assert.deepEqual([...new Set(grounds)], [true, false]);
    assert.equal(grounds.at(-1), true);
  });
});

test("a picture smaller than its box is moved by its own width, not by the box", async () => {
  const { TitleLogo } = open({ m: { src: "m", look: look({ left: 0.25, right: 0.75 }) } });
  await withDomPage(async ({ document, window, render, act }) => {
    const paint = withPlaces(window, { width: 440, height: 124 });
    await render(<TitleLogo src="m" alt="" />);
    await act(() => load(window));
    paint();
    assert.equal(placed(document)?.[0], "-18.18%");
  });
});

test("a logo that fades in does so once it is in its place", async () => {
  const { TitleLogo } = open({ m: { src: "m", look: look() } });
  await withDomPage(async ({ document, window, render, act }) => {
    withPlaces(window, { width: 320, height: 124 });
    await render(<TitleLogo src="m" alt="" fade="360ms ease" />);
    const img = document.querySelector("img")!;
    assert.equal(img.style.opacity, "0");
    await act(() => load(window));
    assert.equal(img.style.opacity, "1");
    assert.equal(img.style.transition, "opacity 360ms ease");
  });
});

test("the logo on screen stays, in its place, until the next one is ready", async () => {
  const known: Record<string, Settled> = {
    a: { src: "a", look: look({ left: 0.25, right: 0.75, repair: "white" }) },
  };
  let answer: (settled: Settled) => void = () => {};
  const { TitleLogo } = open(known, new Promise((done) => (answer = done)));
  await withDomPage(async ({ document, window, render, act }) => {
    const paint = withPlaces(window, { width: 320, height: 124 });
    let there = 0;
    const logo = (src: string) => <TitleLogo keep src={src} alt="" onLoad={() => there++} />;
    const img = () => document.querySelector("img")!;
    await render(logo("a"));
    await act(() => load(window));
    paint();
    const before = placed(document);
    await render(logo("b"));
    assert.equal(img().getAttribute("src"), "a", "b is measured first");
    await act(() => answer({ src: "b", look: look() }));
    assert.equal(img().getAttribute("src"), "b");
    paint();
    assert.equal(img().style.visibility, "");
    assert.deepEqual(placed(document), before);
    assert.equal(img().dataset.logoRepair, "white");
    assert.equal(there, 1);
    await act(() => load(window));
    paint();
    assert.equal(placed(document), null);
    assert.equal(img().dataset.logoRepair, undefined);
    assert.equal(there, 2);
  });
});

test("the logo of one title is gone at once when the place turns to the next one", async () => {
  const { TitleLogo } = open({ a: { src: "a", look: look() } }, new Promise<Settled>(() => {}));
  await withDomPage(async ({ document, window, render, act }) => {
    withPlaces(window, { width: 320, height: 124 });
    await render(<TitleLogo src="a" alt="" />);
    await act(() => load(window));
    await render(<TitleLogo src="b" alt="" />);
    assert.equal(document.querySelector("img")!.getAttribute("src"), "b");
    assert.equal(document.querySelector("img")!.style.visibility, "hidden");
  });
});
