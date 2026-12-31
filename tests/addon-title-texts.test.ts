import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";
import { COPY_FOUND_BY_NAME, FOUND_BY_NAME } from "../src/lib/streams/title-imdb-lookup.ts";

const TEXTS = [
  FOUND_BY_NAME,
  COPY_FOUND_BY_NAME,
  "No source starts by itself",
  "Sources were found for the next episode, but none that Harbor downloads without asking.",
  "Sources were found, but none that Harbor downloads without asking.",
  "couldn't load episodes",
  "Cinemeta supplies titles and descriptions. Harbor also looks up titles there that only an addon knows, so that other addons can find sources for them. Turn it off when an installed metadata addon supplies titles and descriptions instead.",
];

const locales = new URL("../src/lib/i18n/locales/", import.meta.url);
const languages = readdirSync(locales, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

test("what Harbor says about titles found by name is there in every language", async () => {
  assert.equal(languages.length, 16);
  for (const language of languages) {
    const { default: words } = await import(new URL(`${language}.ts`, locales).href);
    for (const text of TEXTS) {
      assert.ok(words[text], `${language}: ${text}`);
      assert.equal(words[text] === text, language === "en", `${language}: ${text}`);
    }
  }
});
