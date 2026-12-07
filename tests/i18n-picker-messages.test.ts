import assert from "node:assert/strict";
import test from "node:test";
import ar from "../src/lib/i18n/locales/ar/settings-refinements.ts";
import de from "../src/lib/i18n/locales/de/settings-refinements.ts";
import es from "../src/lib/i18n/locales/es/settings-refinements.ts";
import fr from "../src/lib/i18n/locales/fr/settings-refinements.ts";
import hi from "../src/lib/i18n/locales/hi/settings-refinements.ts";
import id from "../src/lib/i18n/locales/id/settings-refinements.ts";
import it from "../src/lib/i18n/locales/it/settings-refinements.ts";
import ja from "../src/lib/i18n/locales/ja/settings-refinements.ts";
import ko from "../src/lib/i18n/locales/ko/settings-refinements.ts";
import pl from "../src/lib/i18n/locales/pl/settings-refinements.ts";
import pt from "../src/lib/i18n/locales/pt/settings-refinements.ts";
import ru from "../src/lib/i18n/locales/ru/settings-refinements.ts";
import tr from "../src/lib/i18n/locales/tr/settings-refinements.ts";
import vi from "../src/lib/i18n/locales/vi/settings-refinements.ts";
import zh from "../src/lib/i18n/locales/zh/settings-refinements.ts";

const catalogs = { ar, de, es, fr, hi, id, it, ja, ko, pl, pt, ru, tr, vi, zh };

const KEYS = [
  "Your debrid had a problem with this torrent. Pick a different source or try again.",
  "Your debrid couldn't produce a playable link for this file. Pick a different source or try again.",
];

const placeholders = (value: string) => (value.match(/\{[a-zA-Z_][a-zA-Z0-9_]*\}/g) ?? []).sort();

test("every locale translates the two picker failure messages", () => {
  for (const [lang, catalog] of Object.entries(catalogs)) {
    for (const key of KEYS) {
      const value = catalog[key];
      assert.equal(typeof value, "string", `${lang}: missing ${JSON.stringify(key)}`);
      assert.ok(value.trim().length > 0, `${lang}: empty translation for ${JSON.stringify(key)}`);
      assert.notEqual(value, key, `${lang}: still the English fallback for ${JSON.stringify(key)}`);
      assert.deepEqual(
        placeholders(value),
        placeholders(key),
        `${lang}: placeholders differ for ${JSON.stringify(key)}`,
      );
    }
  }
});
