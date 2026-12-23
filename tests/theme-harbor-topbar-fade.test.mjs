import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import "./_localstorage-stub.ts";
import { createElement as h } from "react";
import { cssRules } from "./helpers/css-rules.ts";
import { blank, menuPage } from "./helpers/harbor-menu.ts";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";

const FADE = "[data-harbor-topbar-fade]";

/** The real top bar over one page that scrolls. `run` gets a way to scroll and to see the fade. */
async function withTopbar(given, run) {
  const { mocks } = menuPage(given);
  let place = { view: "home", topKind: "home", ...given.place };
  const { Topbar } = evaluateModule(
    "src/chrome/topbar.tsx",
    new Proxy(
      {
        ...mocks,
        "@/lib/view": { useView: () => ({ canGoBack: true, setView() {}, ...place }) },
        "@/lib/iptv/playlists-store": { usePlaylists: () => [] },
        "@/lib/search-context": { useSearchActions: () => ({ setOpen() {} }) },
        "@/lib/together/provider": {
          useTogether: () => ({ snapshot: { state: "idle", participants: [] } }),
        },
        "@/lib/together/use-self-identity": { useSelfIdentity: () => ({}) },
      },
      { has: () => true, get: (known, name) => known[name] ?? blank },
    ),
  );
  await withDomPage(async ({ document, window, render, act }) => {
    globalThis.requestAnimationFrame = (fn) => window.setTimeout(fn, 0);
    globalThis.cancelAnimationFrame = (id) => window.clearTimeout(id);
    const page = document.createElement("div");
    page.innerHTML = "<div class='harbor-layer-active'><main></main></div>";
    document.body.append(page);
    const main = page.querySelector("main");
    const settle = () => act(() => new Promise((done) => window.setTimeout(done, 10)));
    const draw = async () => {
      await render(h(Topbar, { key: "bar" }));
      await settle();
    };
    await draw();
    await run({
      document,
      fade: () => document.querySelector(FADE),
      scroll: async (top) => {
        main.scrollTop = top;
        main.dispatchEvent(new window.Event("scroll"));
        await settle();
      },
      go: async (topKind, top) => {
        place = { view: "home", topKind };
        main.scrollTop = top;
        await draw();
      },
    });
  });
}

test("the fade comes once the page is scrolled and goes with it", async () => {
  await withTopbar({}, async ({ fade, scroll, go }) => {
    assert.ok(fade(), "it is there");
    assert.equal(fade().style.opacity, "0", "the picture at the top is free");
    assert.equal(fade().getAttribute("aria-hidden"), "true");
    await scroll(30);
    assert.equal(fade().style.opacity, "0");
    await scroll(300);
    assert.equal(fade().style.opacity, "1");
    await scroll(0);
    assert.equal(fade().style.opacity, "0");
    // A page that comes back scrolled has it from the start.
    await go("meta", 500);
    assert.equal(fade().style.opacity, "1");
  });
});

test("the blur a user chose takes its place", async () => {
  const blur = { topbarScrollBlur: true, topbarAppearance: "glass" };
  await withTopbar({ settings: blur }, async ({ document, fade, scroll }) => {
    assert.equal(fade(), null);
    await scroll(300);
    const behind = document.querySelector("header > [aria-hidden]");
    assert.equal(behind.style.opacity, "1");
  });
  // Chosen, but the see-through bar never draws it: the fade stays.
  const unseen = { topbarScrollBlur: true, topbarAppearance: "transparent" };
  await withTopbar({ settings: unseen }, async ({ fade }) => assert.ok(fade()));
});

test("Settings has no letters under the bar, and every other theme no fade", async () => {
  for (const given of [
    { place: { view: "settings", topKind: "settings" } },
    { preset: "harbor-classic" },
    { preset: "cool-grey" },
    { kid: true },
    { studio: true },
  ])
    await withTopbar(given, async ({ document }) => {
      assert.equal(document.querySelector("header > [aria-hidden]"), null, JSON.stringify(given));
    });
});

test("it is drawn from the page's own colour, without a blur, and lets clicks through", () => {
  const css = readFileSync(new URL("../src/themes/harbor/harbor.css", import.meta.url), "utf8");
  const body = cssRules(css)
    .filter((rule) => rule.selectors.some((s) => s.endsWith(FADE)))
    .map((rule) => rule.body)
    .join(" ");
  assert.match(body, /background-image: linear-gradient\([^;]*var\(--color-canvas\)/);
  assert.match(body, /pointer-events: none/);
  assert.doesNotMatch(body, /filter|mask/);
});
