// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { pageLevelHasSelectors } from "./helpers/page-level-has.ts";

// Harbor's stylesheet may only reach the Harbor theme outside Big Picture, and its row names only
// shells that are neither a kid shell nor one with TV-style cards. These are selector checks.
const css: string = readFileSync(
  new URL("../src/themes/harbor/harbor.css", import.meta.url),
  "utf8",
);

const ROOT = 'html[data-theme-card="harbor"]:not([data-big-picture="true"])';
const SHELL = '[data-harbor-shell]:not([data-kids="on"]):not([data-row-cards="tv"])';
const NOT_IN_KIDS_PAGE = ':not([data-kids="on"] *)';

type Rule = { selectors: string[]; body: string };

function rules(text: string): Rule[] {
  const plain = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const found: Rule[] = [];
  for (const match of plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    found.push({
      selectors: match[1]
        .split(",")
        .map((s) => s.replace(/\s+/g, " ").trim())
        .filter(Boolean),
      body: match[2],
    });
  }
  return found;
}

const all = rules(css);
// Row names: the heading, the gap of the row, the picks heading, and the size variable.
const rowNameRules = all.filter(
  (rule) =>
    /--row-title-size/.test(rule.body) ||
    rule.selectors.some((s) => /harbor-row-title|harbor-row-shell|harbor-picks-heading/.test(s)),
);

test("the stylesheet is plain rules the scan can read", () => {
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /@/);
  assert.ok(all.length > 5);
});

test("every rule is scoped to the Harbor theme outside Big Picture", () => {
  const outside = all
    .flatMap((rule) => rule.selectors)
    .filter((s) => !(s === ROOT || s.startsWith(`${ROOT} `)));
  assert.deepEqual(outside, []);
});

test("row names change only in grown-up shells without TV-style cards", () => {
  for (const kind of ["harbor-row-title", "harbor-row-shell", "harbor-picks-heading"]) {
    assert.ok(
      rowNameRules.some((rule) => rule.selectors.some((s) => s.includes(kind))),
      `a rule for ${kind}`,
    );
  }
  assert.ok(rowNameRules.some((rule) => /--row-title-size/.test(rule.body)));
  const unscoped = rowNameRules
    .flatMap((rule) => rule.selectors)
    .filter((s) => !s.startsWith(`${ROOT} ${SHELL} `) || !s.includes(NOT_IN_KIDS_PAGE));
  assert.deepEqual(unscoped, []);
});

test("no rule asks a :has() question of the whole page", () => {
  assert.deepEqual(pageLevelHasSelectors(css), []);
});
