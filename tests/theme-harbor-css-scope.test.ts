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
// Row names: the heading, the gap of the row, the picks heading, the headings that callers draw
// themselves (harbor-row-heading), and the size variable.
const rowNameRules = all.filter(
  (rule) =>
    /--row-title-size/.test(rule.body) ||
    rule.selectors.some((s) =>
      /harbor-row-title|harbor-row-shell|harbor-picks-heading|harbor-row-heading/.test(s),
    ),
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
  for (const kind of [
    "harbor-row-title",
    "harbor-row-shell",
    "harbor-picks-heading",
    "harbor-row-heading",
  ]) {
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

test("the heading classes take Harbor's size, not only its variable", () => {
  for (const kind of ["harbor-picks-heading", "harbor-row-heading"]) {
    assert.ok(
      all.some(
        (rule) =>
          rule.selectors.some((s) => s.includes(kind)) &&
          /(^|[;\s])font-size\s*:\s*var\(--row-title-size\)/.test(rule.body),
      ),
      `${kind} sets font-size`,
    );
  }
});

const ART = "[data-row-skeleton-art]";
const POSTER_ART = '[data-row-skeleton-art="portrait"]';
const RANK_ART = '[data-row-skeleton-art="rank"]';
const CAPTION = "[data-row-skeleton-caption]";
const bodyOf = (pick: (s: string) => boolean) =>
  all.filter((rule) => rule.selectors.some(pick)).map((rule) => rule.body.replace(/\s+/g, " "));

test("a placeholder in a cell wider than one column is never taller than a poster", () => {
  // Every poster-like placeholder (not the number row's), inside a row's track.
  const selectors = all
    .flatMap((rule) => rule.selectors)
    .filter((s) => s.includes(`.harbor-row-track ${ART}:not(${RANK_ART})`));
  assert.ok(selectors.length > 0, "a rule for the placeholder's poster box");
  for (const s of selectors) assert.ok(s.startsWith(`${ROOT} `), s);
  const bodies = bodyOf((s) => s.includes(`${ART}:not(${RANK_ART})`));
  assert.ok(
    bodies.some(
      (b) => /aspect-ratio: auto/.test(b) && /height: var\(--row-poster-height\)/.test(b),
    ),
  );
});

// Row marks the track of a row that holds poster cards; rows of people, manga or games do not
// have a Harbor caption and keep Row's own placeholder.
test("only a row of poster cards reserves the room of a Harbor caption", () => {
  const captions = all.flatMap((rule) => rule.selectors).filter((s) => s.includes(CAPTION));
  assert.ok(captions.length > 0);
  const unmarked = captions.filter(
    (s) => !s.includes(" .harbor-row-track[data-row-poster-cards] "),
  );
  assert.deepEqual(unmarked, []);
});

test("a number placeholder without a caption is as tall as the number card's poster", () => {
  const bare = `${RANK_ART}[data-row-skeleton-bare]`;
  const selectors = all.flatMap((rule) => rule.selectors).filter((s) => s.includes(bare));
  assert.equal(selectors.length, 1);
  assert.ok(selectors[0].startsWith(`${ROOT} ${SHELL} .harbor-row-track `), selectors[0]);
  assert.ok(selectors[0].includes(NOT_IN_KIDS_PAGE), selectors[0]);
  // It has to win over the rule with the caption: more specific, and nothing else sets a height.
  const [body] = bodyOf((s) => s.includes(bare));
  assert.match(body, /height: calc\(var\(--row-poster-height\) \* [\d.]+\)/);
  assert.doesNotMatch(body, /--card-title-scale/);
});

test("in grown-up shells a placeholder reserves the room of a Harbor card under its poster", () => {
  const isRank = (s: string) => s.includes(RANK_ART) && !s.includes(`:not(${RANK_ART})`);
  const selectors = all
    .flatMap((rule) => rule.selectors)
    .filter((s) => s.includes(`${POSTER_ART} + ${CAPTION}`) || isRank(s));
  assert.ok(
    selectors.some((s) => s.includes(`${POSTER_ART} + ${CAPTION}`)),
    "shelf caption rule",
  );
  assert.ok(selectors.some(isRank), "number row rule");
  // Kid shells, TV-style cards and the kids page keep TopRankCard and today's poster cards.
  for (const s of selectors) {
    assert.ok(s.startsWith(`${ROOT} ${SHELL} `), s);
    assert.ok(s.includes(NOT_IN_KIDS_PAGE), s);
  }
  const caption = bodyOf((s) => s.includes(`${POSTER_ART} + ${CAPTION}`)).join(" ");
  assert.match(caption, /height: calc\(/);
  assert.match(caption, /var\(--card-title-scale, 1\)/);
  const rank = bodyOf(isRank).join(" ");
  assert.match(rank, /aspect-ratio: auto/);
  assert.match(rank, /var\(--row-poster-height\)/);
  assert.match(rank, /var\(--card-title-scale, 1\)/);
});

test("no rule asks a :has() question of the whole page", () => {
  assert.deepEqual(pageLevelHasSelectors(css), []);
});
