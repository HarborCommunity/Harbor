import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { JSDOM } from "jsdom";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { createRoot } from "react-dom/client";

// Row's placeholder for a cell that has not mounted its card names its poster box (with the
// row's shape) and its caption box, so a theme's stylesheet can size them without knowing
// Row's utility classes. Nothing else about the placeholder changes.
function loadRow(settings) {
  const mocks = {
    react: React,
    "react/jsx-runtime": jsx,
    "@/lib/poster-dock": { resetPosterDock: () => {}, updatePosterDock: () => {} },
    "@/lib/visibility": { observeResize: () => () => {}, observeWithin: () => () => {} },
    "@/lib/scroll-activity": { isScrollActive: () => false },
    "@/lib/settings": { useSettings: () => ({ settings }) },
    "@/lib/i18n": { useT: () => (s) => s, useUiLanguage: () => "en", isRtl: () => false },
    "@/lib/view": {
      useViewActions: () => ({ rememberRowScroll: () => {}, recallRowScroll: () => null }),
    },
    "lucide-react": { ChevronLeft: () => null, ChevronRight: () => null },
    "./nav-arrow": { NavChevron: () => null },
  };
  const code = ts.transpileModule(
    readFileSync(new URL("../src/components/row.tsx", import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  ).outputText;
  const exports = {};
  new Function("require", "exports", code)((name) => mocks[name] ?? {}, exports);
  return exports;
}

async function placeholder(shape, settingsPatch = {}) {
  const dom = new JSDOM("<div id='app'></div>", { url: "http://localhost/" });
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  };
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { RowSkeletonCard } = loadRow({
    posterRadius: 12,
    hidePosterTitles: false,
    ...settingsPatch,
  });
  const root = createRoot(dom.window.document.querySelector("#app"));
  try {
    await React.act(() => root.render(React.createElement(RowSkeletonCard, { shape })));
    const app = dom.window.document.querySelector("#app");
    const art = app.querySelector("[data-row-skeleton-art]");
    const caption = app.querySelector("[data-row-skeleton-caption]");
    return {
      art: art ? art.getAttribute("data-row-skeleton-art") : "none",
      // The caption box follows the poster box directly (the stylesheet's sibling rule).
      captionAfterArt: !!caption && art?.nextElementSibling === caption,
      caption: !!caption,
    };
  } finally {
    await React.act(() => root.unmount());
    dom.window.close();
    Object.assign(globalThis, previous);
  }
}

test("a poster placeholder names its poster box with the row's shape and its caption box", async () => {
  assert.deepEqual(await placeholder("portrait"), {
    art: "portrait",
    captionAfterArt: true,
    caption: true,
  });
  assert.deepEqual(await placeholder("square"), {
    art: "square",
    captionAfterArt: true,
    caption: true,
  });
  assert.deepEqual(await placeholder("landscape"), {
    art: "landscape",
    captionAfterArt: false,
    caption: false,
  });
  assert.deepEqual(await placeholder("portrait", { hidePosterTitles: true }), {
    art: "portrait",
    captionAfterArt: false,
    caption: false,
  });
});

test("a number-row placeholder is marked as rank; other shapes carry no mark", async () => {
  assert.deepEqual(await placeholder("rank"), {
    art: "rank",
    captionAfterArt: false,
    caption: false,
  });
  for (const shape of ["service", "tile", "cta"]) {
    assert.deepEqual(
      await placeholder(shape),
      { art: "none", captionAfterArt: false, caption: false },
      shape,
    );
  }
});
