import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const STREAM_ADDON = /torrentio|mediafusion|\bcomet\b|sootio|aio[\s-]?streams/i;
const meta = { id: "tt1", type: "movie", name: "Dune" };
const keys = new Set<string>();
const t = (key: string) => {
  keys.add(key);
  return key;
};
const load = (file: string, known: Record<string, unknown> = {}) =>
  evaluateModule(
    `src/views/${file}.tsx`,
    quietImports({
      "@/lib/i18n": { useT: () => t },
      "@/lib/view": { useView: () => ({ goBack() {}, setView() {}, openSettings() {} }) },
      "./picker-utils": { groupRejections: () => [] },
      ...known,
    }),
  );

const emptyStates = load("play-picker/empty-states");
const { NoSourcesConfiguredModal } = load("play-picker/no-sources-modal");
const { AutoExhaustedModal } = load("play-picker/auto-exhausted-modal");
const { PickerEmptyLadder } = load("play-picker/picker-empty-ladder", {
  "./empty-states": emptyStates,
});
const { InstalledPane } = load("addons/installed-pane");

/** What a person reads on one screen, in the desktop app unless told otherwise. */
async function read(component: any, props: object, desktop = true): Promise<string> {
  let said = "";
  await withDomPage(async (page) => {
    if (desktop) Object.assign(page.window, { __TAURI_INTERNALS__: {} });
    await page.render(createElement(component, props));
    said = page.document.body.textContent ?? "";
  });
  return said;
}

const nothingFound = (isAnime: boolean, desktop?: boolean) =>
  read(emptyStates.NoSourcesState, { addonCount: 1, streamIds: ["tt1"], isAnime }, desktop);
const tips = [
  await nothingFound(true),
  await nothingFound(false),
  await nothingFound(false, false),
];
const screens = [
  ...tips,
  await read(NoSourcesConfiguredModal, { meta }),
  await read(AutoExhaustedModal, { meta, tried: 0, found: 0 }),
  await read(PickerEmptyLadder, {
    meta,
    otherTitles: null,
    result: null,
    streams: [],
    silent: [],
    addonsSettled: true,
    pipelineDone: true,
    streamIds: ["tt1"],
    debridCount: 0,
    addonCount: 1,
    allCount: 0,
    rawCount: 0,
  }),
  await read(InstalledPane, { installed: [] }),
];

test("help for a missing source names no stream addon", () => {
  assert.equal(new Set(tips).size, 3, "each tip is on screen once");
  for (const said of screens) {
    assert.ok(said.length > 20, `the screen says only "${said}"`);
    assert.doesNotMatch(said, STREAM_ADDON);
  }
});

test("the sample row in the badge settings names no stream addon", async () => {
  const { StreamRowPreview } = load("settings/stream-badges-panel/stream-row-preview", {
    "@/lib/i18n": { useT: () => (key: string) => key },
    "@/lib/settings": { useSettings: () => ({ settings: { showQualityBadge: false } }) },
    "@/lib/stream-badges": { useMatchedRules: () => [] },
  });
  const said = await read(StreamRowPreview, {});
  assert.match(said, /4K/);
  assert.doesNotMatch(said, STREAM_ADDON);
});

test("the help is translated in every language and names no stream addon there either", async () => {
  assert.ok(keys.size > 10, `only ${keys.size} texts were asked for`);
  for (const { code } of LANGUAGES) {
    if (code === "en") continue;
    const { default: words } = await import(`../src/lib/i18n/locales/${code}.ts`);
    for (const key of keys) {
      assert.ok(words[key] && words[key] !== key, `${code} has no words for ${key}`);
      assert.doesNotMatch(words[key], STREAM_ADDON, code);
    }
  }
});
