import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";
import "./helpers/window-keys.tsx";

type Seen = (entries: { target: Element; isIntersecting: boolean }[]) => void;
const watched: (() => void)[] = [];
globalThis.IntersectionObserver = class {
  told: Seen;
  constructor(told: Seen) {
    this.told = told;
  }
  observe(target: Element) {
    watched.push(() => this.told([{ target, isIntersecting: true }]));
  }
  unobserve() {}
  disconnect() {}
} as never;
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
window.matchMedia = (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;
globalThis.fetch = () => new Promise(() => {});
/** The open questions for the worlds of Games. */
const waiting: ((reason: Error) => void)[] = [];
Object.assign(globalThis, { askForWorlds: () => new Promise((_, no) => waiting.push(no)) });
registerHooks({
  load: (url, context, next) =>
    url.endsWith("/lib/games/franchises.ts")
      ? {
          format: "module",
          shortCircuit: true,
          source: "export const loadGameWorlds = askForWorlds, loadGameFranchise = askForWorlds;",
        }
      : next(url, context),
});

const { inApp } = await import("./helpers/in-app.tsx");
const { GameHeroSkeleton } = await import("../src/views/games/game-loading.tsx");
const { GameFranchiseWorlds } = await import("../src/views/games/game-franchise-worlds.tsx");

const boxes = () =>
  document.querySelectorAll(".games-skeleton, .games-world-placeholder, .games-world-stage").length;
const retry = () => document.querySelector<HTMLButtonElement>('[role="alert"] button');

test("the top of Games shows no loading boxes beside the word that it could not load", async () => {
  let tries = 0;
  const show = (failed: boolean) => <GameHeroSkeleton failed={failed} retry={() => tries++} />;
  const loading = await renderElement(show(false));
  assert.equal(boxes() > 0, true);
  assert.equal(retry() === null, true);
  await loading.unmount();

  const page = await renderElement(show(true));
  assert.equal(boxes(), 0);
  await act(() => retry()!.click());
  assert.equal(tries, 1);
  await page.unmount();
});

test("the worlds of Games show no loading boxes once they could not load, and can try again", async () => {
  const page = await renderElement(
    inApp(<GameFranchiseWorlds active open={() => {}} browse={() => {}} />),
  );
  assert.equal(boxes() > 0, true);
  await act(() => watched.splice(0).forEach((see) => see()));
  assert.equal(waiting.length, 1);
  await act(() => waiting.pop()!(new TypeError("Failed to fetch")));
  assert.equal(retry() !== null, true);
  assert.equal(boxes(), 0);

  await act(() => retry()!.click());
  assert.equal(waiting.length, 1);
  assert.equal(boxes() > 0, true);
  assert.equal(retry() === null, true);
  await page.unmount();
});
