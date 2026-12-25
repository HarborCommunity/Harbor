import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import { loadSource } from "./helpers/load-source.ts";
import * as matchExplanation from "../src/lib/subtitles/match-explanation.ts";
import * as providerLabel from "../src/lib/subtitles/provider-label.ts";
import * as releaseMatch from "../src/lib/subtitles/release-match.ts";
import type { SubResult } from "../src/lib/subtitles/types.ts";

const none = () => null;
const menus: unknown[] = [];
const { LangGroup } = loadSource("src/components/player/subtitle-menu/search-results.tsx", {
  react: React,
  "react/jsx-runtime": jsxRuntime,
  "lucide-react": new Proxy({}, { get: () => none }),
  "@/components/facts": { Facts: none },
  "@/components/flag": { Flag: none },
  "@/lib/context-menu": {
    useContextMenu: () => ({ openAt: (...args: unknown[]) => menus.push(args) }),
  },
  "@/lib/subtitles/save-to-disk": { saveSubtitleToDisk: none },
  "@/lib/subtitles/added-subs": { markAddedSub() {}, useAddedSubs: () => new Set() },
  "@/lib/subtitles/limit-signal": { wasLimitReached: () => false },
  "@/lib/subtitles/pending-subs": { wasPendingSub: () => false },
  "@/lib/subtitles/translation-jobs": { useTranslationJob: none },
  "@/lib/subtitles/release-match": releaseMatch,
  "@/lib/subtitles/provider-label": providerLabel,
  "@/lib/i18n": { useT: () => (key: string) => key },
  "@/lib/subtitles/match-explanation": matchExplanation,
  "@/lib/subtitles/classification-labels": { subtitleClassificationLabels: () => [] },
}) as { LangGroup: React.ComponentType<Record<string, unknown>> };

const rows = (count: number): SubResult[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `r${i}`,
    url: `https://subs.test/r${i}.srt`,
    lang: "en",
    source: "addon",
  }));

test("rows found later keep the open page and another list starts at the first one", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const root = createRoot(document.getElementById("root")!);
  const show = (items: SubResult[], listKey: string) =>
    React.act(async () =>
      root.render(
        React.createElement(LangGroup, {
          lang: "English",
          items,
          listKey,
          defaultOpen: true,
          onAdd() {},
        }),
      ),
    );
  const page = () =>
    [...document.querySelectorAll("span")]
      .map((el) => /^(\d+)\/\d+$/.exec(el.textContent ?? "")?.[1])
      .find(Boolean);
  try {
    await show(rows(45), "one");
    const next = document.querySelector<HTMLButtonElement>("[aria-label='Next page']")!;
    await React.act(async () => next.click());
    assert.equal(page(), "2");
    await show(rows(50), "one");
    assert.equal(page(), "2");
    await show(rows(50), "two");
    assert.equal(page(), "1");
  } finally {
    await React.act(async () => root.unmount());
    dom.window.close();
  }
});

test("the menu of a row names no source that is only a word of the title", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const root = createRoot(document.getElementById("root")!);
  try {
    await React.act(async () =>
      root.render(
        React.createElement(LangGroup, {
          lang: "English",
          items: [{ ...rows(1)[0], release: "Charlottes.Web.2006.720p" }],
          listKey: "one",
          defaultOpen: true,
          streamHints: { title: "Charlotte's Web" },
          onAdd() {},
        }),
      ),
    );
    const more = [...document.querySelectorAll("button")].at(-1)!;
    await React.act(async () => more.click());
    assert.match(JSON.stringify(menus), /"quality":"720p"/);
  } finally {
    await React.act(async () => root.unmount());
    dom.window.close();
  }
});
