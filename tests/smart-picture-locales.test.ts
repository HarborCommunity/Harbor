import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";
import uiFallback from "../src/lib/i18n/locales/ui-fallback.ts";

type Catalog = Record<string, string>;

const LANGS = LANGUAGES.map(({ code }) => code).filter((code) => code !== "en");

const own = async (lang: string) =>
  (await import(`../src/lib/i18n/locales/${lang}/smart-picture.ts`)).default as Catalog;
const whole = async (lang: string) =>
  (await import(`../src/lib/i18n/locales/${lang}.ts`)).default as Catalog;

const TEXTS = Object.keys(await own("de"));

// "Light" as a strength. The plain text Light is the reader's light theme in every catalog.
const LIGHT = "shaders.load.light";

test("the texts of Smart picture are the ones that wait in English", () => {
  assert.equal(TEXTS.length, 40);
  for (const text of TEXTS.filter((text) => text !== LIGHT)) {
    assert.equal(uiFallback[text], text, text);
  }
});

test("the strength Light has its own text, and English does not show its id", async () => {
  assert.ok(TEXTS.includes(LIGHT));
  const english = (await whole("en"))[LIGHT];
  assert.ok(english && english !== LIGHT);
});

// stages.ts takes its icons from a module the test loader cannot read (import.meta.glob).
function tierLabels(): Record<string, string> {
  const source = readFileSync(
    new URL("../src/views/settings/shaders-panel/stages.ts", import.meta.url),
    "utf8",
  );
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const api: { TIER_LABEL?: Record<string, string> } = {};
  new Function("require", "exports", output)((name: string) => {
    assert.equal(name, "../icons");
    return {};
  }, api);
  return api.TIER_LABEL!;
}

test("the shader library's lightest tier uses the strength's text", () => {
  assert.equal(tierLabels().fast, LIGHT);
});

test("every language says each text of Smart picture, and its catalog shows it", async () => {
  for (const lang of LANGS) {
    const said = await own(lang);
    const catalog = await whole(lang);
    assert.deepEqual(Object.keys(said), TEXTS, `${lang}: other texts than German`);
    for (const [text, value] of Object.entries(said)) {
      assert.ok(value.trim(), `${lang}: ${text} is empty`);
      assert.equal(catalog[text], value, `${lang}: ${text} is written over`);
    }
  }
});
