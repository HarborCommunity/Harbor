import assert from "node:assert/strict";
import test from "node:test";
import { afterFirstPaint } from "../src/lib/after-first-paint.ts";

function frames() {
  const waiting = new Map<number, () => void>();
  let id = 0;
  const globals = globalThis as any;
  globals.requestAnimationFrame = (fn: () => void) => (waiting.set(++id, fn), id);
  globals.cancelAnimationFrame = (at: number) => void waiting.delete(at);
  return () => {
    const now = [...waiting.values()];
    waiting.clear();
    now.forEach((fn) => fn());
  };
}

test("work waits for two frames, and runs without them on a page nobody sees", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const frame = frames();
  let ran = 0;
  afterFirstPaint(() => (ran += 1));
  frame();
  assert.equal(ran, 0);
  frame();
  assert.equal(ran, 1);
  t.mock.timers.tick(60_000);
  assert.equal(ran, 1);

  afterFirstPaint(() => (ran += 1));
  t.mock.timers.tick(5_000);
  assert.equal(ran, 2);
  frame();
  assert.equal(ran, 2);

  afterFirstPaint(() => (ran += 1))();
  frame();
  t.mock.timers.tick(60_000);
  assert.equal(ran, 2);
});
