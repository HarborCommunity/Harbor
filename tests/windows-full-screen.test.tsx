import assert from "node:assert/strict";
import test from "node:test";
import { act } from "./helpers/picker-dom.tsx";
import { left, named, openWindow, press } from "./helpers/window-keys.tsx";

Object.assign(globalThis, { __APP_VERSION__: "0.0.0" });
const { EmbedViewportRoot, openEmbedViewport } = await import("@/components/embed-viewport");
const { ErrorView, showHarborError } = await import("@/components/error-view");

test("a page inside Harbor keeps the keys until Back closes it", async () => {
  const view = await openWindow(() => <EmbedViewportRoot />);
  try {
    await act(() => openEmbedViewport("https://example.com", "Example"));
    const box = document.querySelector('[role="dialog"]')!;
    assert.ok(box?.getAttribute("aria-label"));
    await press("ArrowDown");
    assert.ok(box.contains(document.activeElement), `the keys are on "${named()}"`);
    await press("Escape");
    assert.equal(document.querySelector('[role="dialog"]') === null, true);
    assert.equal(left, 0);
  } finally {
    await view.unmount();
  }
});

test("the page that says what went wrong keeps the keys, and Back takes it away", async () => {
  const view = await openWindow(() => <ErrorView />);
  try {
    await act(() => showHarborError({ title: "Broken", message: "It broke.", code: "test" }));
    const box = document.querySelector('[role="dialog"]')!;
    assert.ok(box?.getAttribute("aria-label"));
    await press("ArrowDown");
    assert.ok(box.contains(document.activeElement), `the keys are on "${named()}"`);
    await press("Escape");
    assert.equal(document.querySelector('[role="dialog"]') === null, true);
    assert.equal(left, 0);
  } finally {
    await view.unmount();
  }
});
