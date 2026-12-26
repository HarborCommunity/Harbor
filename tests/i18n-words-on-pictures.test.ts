import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";
import { ensureUiLocale } from "../src/lib/i18n/load-locale.ts";
import { setUiLanguage } from "../src/lib/i18n/store.ts";
import { t } from "../src/lib/i18n/translate.ts";
import { THEME_PRESETS } from "../src/lib/theme.ts";

test("a saved title's button and the words under each look are not left in English", async () => {
  const words = ["In library", ...Object.values(THEME_PRESETS).map((look) => look.blurb)];
  const english: string[] = [];
  for (const { code } of LANGUAGES) {
    if (code === "en") continue;
    await ensureUiLocale(code);
    setUiLanguage(code);
    for (const word of words) if (t(word) === word) english.push(`${code}: ${word}`);
  }
  assert.deepEqual(english, []);
});
