import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";

// With the dock effect on, the track of a row reaches 56 pixels over what stands above and below it, so
// that its cards can grow. The heading above and the "Retry" below have to lie over that room, or their
// buttons take no click there.
test("what stands above and below a row on Games lies over the room the row keeps for its cards", () => {
  const css = readFileSync("src/views/games/games.css", "utf8").replace(/@import[^;]+;/g, "");
  const { window } = new JSDOM(
    `<style>${css}</style><div class="games-view"><div class="games-section-heading"></div><div class="games-inline-status"></div></div>`,
  );
  const own = /title \|\| onViewAll[\s\S]+?hasHeader && \(\s*<div\s+className="relative z-(\d+) /;
  const [, rowHeading] = own.exec(readFileSync("src/components/row.tsx", "utf8"))!;
  for (const part of [".games-section-heading", ".games-inline-status"]) {
    const style = window.getComputedStyle(window.document.querySelector(part)!);
    assert.equal(style.position, "relative", part);
    assert.equal(style.zIndex, rowHeading, `${part} as high as the heading a row brings along`);
  }
});
