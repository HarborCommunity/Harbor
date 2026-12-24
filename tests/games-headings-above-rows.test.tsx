import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";

// With the dock effect on, the track of a row reaches 56 pixels up over what stands above it, so that
// its cards can grow. A heading has to lie over that room, or its buttons take no click there.
test("the heading above a row on Games lies over the room the row keeps for its cards", () => {
  const css = readFileSync("src/views/games/games.css", "utf8").replace(/@import[^;]+;/g, "");
  const { window } = new JSDOM(
    `<style>${css}</style><div class="games-view"><div class="games-section-heading"></div></div>`,
  );
  const heading = window.getComputedStyle(window.document.querySelector(".games-section-heading")!);
  const own = /title \|\| onViewAll[\s\S]+?hasHeader && \(\s*<div\s+className="relative z-(\d+) /;
  const [, rowHeading] = own.exec(readFileSync("src/components/row.tsx", "utf8"))!;
  assert.equal(heading.position, "relative");
  assert.equal(heading.zIndex, rowHeading, "as high as the heading a row brings along");
});
