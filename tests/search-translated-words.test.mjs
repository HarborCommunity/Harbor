import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import { MOVIE_GENRES } from "../src/lib/feed/tags.ts";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";

const require = createRequire(import.meta.url);

function load(path, mocks) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: path,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", outputText)(
    (name) => {
      if (name.startsWith("@/components/icons/")) return icons;
      assert.ok(Object.hasOwn(mocks, name), `Unexpected dependency: ${name}`);
      return mocks[name];
    },
    module,
    module.exports,
  );
  return module.exports;
}

const icons = new Proxy({}, { get: (_, name) => (name === "__esModule" ? true : () => null) });
/** Marks what went through the translation, so a word that did not is told apart. */
const t = (key, vars) => `<${[key, ...Object.values(vars ?? {})].join("|")}>`;
const shared = {
  react: React,
  "react/jsx-runtime": require("react/jsx-runtime"),
  "lucide-react": icons,
  "@/lib/i18n": { t, useT: () => t },
};

async function render(tst, element) {
  const dom = new JSDOM("<!doctype html><div id='app'></div>");
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IntersectionObserver: class {
      observe() {}
      disconnect() {}
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const app = document.querySelector("#app");
  const root = createRoot(app);
  tst.after(() => React.act(async () => root.unmount()));
  await React.act(async () => root.render(element));
  return {
    text: (selector) => [...app.querySelectorAll(selector)].map((el) => el.textContent),
    press: (label) =>
      React.act(async () => {
        const button = [...app.querySelectorAll("button")].find((b) =>
          b.textContent.includes(label),
        );
        assert.ok(button, `no button says ${label}`);
        button.click();
      }),
  };
}

test("a live channel that was found is described in the chosen language", async (tst) => {
  const played = [];
  const { LiveTvRow } = load("src/components/search/live-tv-row.tsx", {
    ...shared,
    "@/lib/view": { useView: () => ({ openPlayer: (src) => played.push(src) }) },
    "@/lib/context-menu": { useContextMenu: () => ({ open: () => {} }) },
  });
  const channel = { url: "http://tv", logo: null, playlistId: "p", playlistName: "Mine" };
  const items = [
    { ...channel, channelId: "1", name: "Das Erste", group: "News" },
    { ...channel, channelId: "2", name: "Arte", group: null },
  ];
  const page = await render(tst, React.createElement(LiveTvRow, { items, onClose: () => {} }));
  assert.deepEqual(page.text("h3"), [t("Live TV")]);

  await page.press("Das Erste");
  await page.press("Arte");
  const said = played.map(({ meta, title, subtitle }) => ({
    id: meta.id,
    names: [meta.name, title],
    description: meta.description,
    releaseInfo: meta.releaseInfo,
    subtitle,
  }));
  assert.deepEqual(said, [
    {
      id: "iptv:1",
      names: ["Das Erste", "Das Erste"],
      description: t("Live channel: {group}", { group: "News" }),
      releaseInfo: t("Live"),
      subtitle: "News",
    },
    {
      id: "iptv:2",
      names: ["Arte", "Arte"],
      description: t("Live channel"),
      releaseInfo: t("Live"),
      subtitle: t("Live"),
    },
  ]);
});

test("a genre is shown in the chosen language and asked for by its own name", async (tst) => {
  const asked = [];
  const ask = async (genre) => {
    asked.push(genre);
    return [];
  };
  const { EmptyState } = load("src/components/search/empty-state.tsx", {
    ...shared,
    "@/lib/feed/tags": { MOVIE_GENRES },
    "@/lib/parental": { useParental: () => ({ hiddenTabs: {} }) },
    "@/lib/search-context": { useSearch: () => ({ recent: [] }) },
    "@/lib/settings": { useSettings: () => ({ settings: { tmdbKey: "", streaming: {} } }) },
    "@/lib/surprise-me": {},
    "@/lib/providers/tmdb": {},
    "@/lib/providers/streaming": { SERVICES: {}, providerIdsFor: () => "" },
    "@/lib/view": { useView: () => ({}) },
    "@/lib/cinemeta": { topMovies: ask, topSeries: ask },
    "@/components/pick-card": { PickCard: () => null },
  });
  const page = await render(
    tst,
    React.createElement(EmptyState, { onClose() {}, onOpenGuide() {} }),
  );
  const buttons = page.text("button");
  for (const genre of Object.keys(MOVIE_GENRES)) assert.ok(buttons.includes(t(genre)), genre);

  await page.press(t("Horror"));
  assert.deepEqual(page.text("h3"), [t("Horror")]);
  assert.ok(page.text("p")[0].startsWith(t("No titles found for {genre}", { genre: t("Horror") })));
  assert.ok(asked.length > 0);
  assert.deepEqual([...new Set(asked)], ["Horror"]);
});

test("every genre has a word in every language", async () => {
  for (const { code } of LANGUAGES) {
    if (code === "en") continue;
    const catalog = (await import(`../src/lib/i18n/locales/${code}.ts`)).default;
    const missing = Object.keys(MOVIE_GENRES).filter((genre) => !catalog[genre]);
    assert.deepEqual(missing, [], code);
  }
});
