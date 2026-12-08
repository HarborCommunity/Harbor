import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { createRoot } from "react-dom/client";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";
import { shaderEntry } from "@/lib/player/shader-catalog";
import * as stageLabels from "@/views/settings/shaders-panel/stage-labels";

const h = React.createElement;

function load(file: string, dependencies: Record<string, unknown>) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const api: Record<string, unknown> = {};
  new Function("require", "exports", output)((name: string) => {
    assert.ok(name in dependencies, `Unexpected import ${name}`);
    return dependencies[name];
  }, api);
  return api;
}

// What a language shows for the id of the lighter variant. The word is short, as real ones are;
// the id is not.
const LIGHTER = "shaders.variant.light";
let shown: Record<string, string> = {};

function loadCard() {
  const stages = load("../src/views/settings/shaders-panel/stages.ts", {
    "../icons": {},
    "./stage-labels": stageLabels,
  });
  const none = () => null;
  return load("../src/views/settings/shaders-panel/shader-card.tsx", {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "../icons": { Check: none, Download: none, ExternalLink: none, Loader2: none, RefreshCw: none },
    "@/lib/shaders": { downloadShader: async () => "" },
    "@/lib/keyboard-navigation": { tvFocus: () => {} },
    "@/lib/keyboard-navigation/geometry": { navOwnsFocus: () => false },
    "@/lib/settings": {
      useSettings: () => ({
        settings: {
          playerShaders: {
            fsrcnnx: { enabled: true, dir: "C:/shaders/fsrcnnx" },
            ravu: { enabled: true, dir: "C:/shaders/ravu" },
            nnedi3: { enabled: true, dir: "C:/shaders/nnedi3" },
          },
        },
        update: () => {},
      }),
    },
    "@/lib/i18n": { useT: () => (key: string) => shown[key] ?? key },
    "@/lib/window": { openUrl: () => {} },
    "../shared": {
      RowNote: none,
      ToggleRow: none,
      Segmented: ({ options }: { options: Array<{ label: string }> }) =>
        h("div", { "data-options": options.map((o) => o.label).join("|") }),
    },
    "../kit": {
      Nested: ({ children }: { children: React.ReactNode }) => h("div", null, children),
      ROW_ACTION: "",
      ROW_ACTION_PRIMARY: "",
      SettingRow: ({
        label,
        wide,
        children,
      }: {
        label: string;
        wide?: boolean;
        children?: React.ReactNode;
      }) => h("div", { "data-row": label, "data-wide": String(!!wide) }, children),
    },
    "./before-after": { BeforeAfter: none },
    "./stages": stages,
    "@/assets/shader-logos/amd.svg?url": { default: "" },
    "@/assets/shader-logos/nvidia.svg?url": { default: "" },
    "@/assets/shader-logos/qualcomm.svg?url": { default: "" },
  }).ShaderCard as React.ComponentType<{ entry: unknown }>;
}

async function variantRow(id: string, words: Record<string, string>) {
  const dom = new JSDOM("<div id='root'></div>");
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
  };
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const root = createRoot(document.getElementById("root")!);
  shown = words;
  try {
    const ShaderCard = loadCard();
    await React.act(async () => root.render(h(ShaderCard, { entry: shaderEntry(id) })));
    const row = document.querySelector('[data-row="Variant"]');
    assert.ok(row, "the variant row is shown");
    return {
      options: row.querySelector("[data-options]")!.getAttribute("data-options")!.split("|"),
      wide: row.getAttribute("data-wide") === "true",
    };
  } finally {
    await React.act(async () => root.unmount());
    dom.window.close();
    Object.assign(globalThis, previous);
    shown = {};
  }
}

test("the variant picker is sized by the words it shows, not by their ids", async () => {
  const row = await variantRow("fsrcnnx", { [LIGHTER]: "Light" });
  assert.ok(row.options.includes(LIGHTER), "Segmented gets the id to say");
  assert.equal(row.wide, false);
});

// Hangul and CJK signs are a full em wide, about twice a Latin letter. These Korean words are the
// ones seen breaking onto a second line beside the label, in a browser.
test("words in full-width signs that do not fit beside the label go under it", async () => {
  const row = await variantRow("nnedi3", {
    "32 neurons": "뉴런 32개",
    "64 neurons": "뉴런 64개",
    "128 neurons": "뉴런 128개",
  });
  assert.equal(row.wide, true);
});

test("words in full-width signs that fit stay beside the label", async () => {
  const row = await variantRow("ravu", {
    "Radius 2": "반경 2",
    "Radius 3": "반경 3",
    "Radius 4": "반경 4",
  });
  assert.equal(row.wide, false);
});
