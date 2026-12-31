import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import postcss from "postcss";
import { remoteHoverStyles } from "../scripts/remote-hover.mjs";

test("Harbor's menu, Midnight, settings, cards and lazy music CSS use the remote hit branch", async () => {
  const { window } = new JSDOM(`<html data-theme-card="harbor" data-theme-layout="midnight">
    <aside data-harbor-menu="hidden"><button data-harbor-nav></button></aside>
    <button class="midnight-item"></button>
    <button class="hset-btn"></button>
    <div class="music-cover-card"><button class="music-cover-play"></button></div>
    <div data-scene-painted><img></div>
  </html>`);
  const doc = window.document;
  try {
    for (const [file, marker, subject, inverse] of [
      ["themes/harbor/menu.css", "aside", "aside"],
      ["themes/harbor/menu.css", "[data-harbor-nav]", "[data-harbor-nav]"],
      ["themes/midnight/styles/midnight.css", ".midnight-item", ".midnight-item"],
      ["index.css", ".hset-btn", ".hset-btn"],
      ["components/music/music-cover-card.css", ".music-cover-card", ".music-cover-play"],
      ["lib/scene/scene.css", "[data-scene-painted]", "img", true],
    ]) {
      const from = fileURLToPath(new URL("../src/" + file, import.meta.url));
      const { root } = await postcss([remoteHoverStyles]).process(readFileSync(from, "utf8"), {
        from,
      });
      const selectors = [];
      root.walkRules((rule) => {
        for (const selector of rule.selectors) {
          if (selector.includes(marker) && selector.includes("[data-remote-hover]"))
            selectors.push(selector);
        }
      });
      const matches = () => selectors.some((s) => doc.querySelector(subject).matches(s));
      const target = doc.querySelector(marker);
      assert.equal(matches(), !!inverse, marker);
      target.setAttribute("data-remote-hover", "");
      assert.equal(matches(), !inverse, marker);
      target.removeAttribute("data-remote-hover");
    }
  } finally {
    window.close();
  }
});
