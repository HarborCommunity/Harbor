import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { kawaiiCss } from "../src/lib/theme-kawaii.ts";

// JSDOM knows neither "nth-child(1 of ...)" nor the width of a window. These pages hold nothing that is
// fixed, so the first and the last child say the same, and the rules for a wide window always count.
const wide = kawaiiCss
  .replace(/:nth-child\(1 of :not\(\[class~="fixed"\]\)\)/g, ":first-child")
  .replace(/:nth-last-child\(1 of :not\(\[class~="fixed"\]\)\)/g, ":last-child")
  .replace(/@media \(min-width: 1024px\)/g, "@media all");

function frames(page: string) {
  const { window } = new JSDOM(`<style>${wide}</style><div id="root"><main>${page}</main></div>`);
  return [...window.document.querySelectorAll("main > *")].map((frame) => {
    const style = window.getComputedStyle(frame);
    const [across, down = across] = style.getPropertyValue("overflow").split(" ");
    return { round: style.getPropertyValue("border-end-start-radius"), across, down };
  });
}

// A box that is cut off on both sides is cut along its round corners. The browser then needs a stencil as
// tall as the box for everything inside that has a layer of its own, and this box is as tall as the page.
test("the round frame of a Kawaii page cuts off sideways only", () => {
  const [frame] = frames("<div>Library</div>");
  assert.equal(frame.round, "14px");
  assert.equal(frame.across, "clip");
  assert.equal(frame.down, "visible");
});

test("the first part of a longer Kawaii page still cuts off on every side", () => {
  const [first, last] = frames("<section>Picture</section><div>Rows</div>");
  assert.deepEqual([first.across, first.down], ["clip", "clip"]);
  assert.notEqual(first.round, "14px");
  assert.equal(last.round, "14px");
});
