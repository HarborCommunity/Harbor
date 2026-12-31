import assert from "node:assert/strict";
import test from "node:test";
import { sortGroups, sortItems, sortOwned, sortedGroups } from "./helpers/library-sorting.mjs";

const titles = ["Été", "A 2", "ete", "A 10", "", "ß", "SS", "東京", "Å", "a"];
const compare = (a, b) => (a ?? "").localeCompare(b ?? "", undefined, { sensitivity: "base" });
const entries = Object.freeze(titles.map((name, date) => ({ meta: { name }, date })));

test("library title sort keeps default locale, missing names and stable ties", () => {
  const items = Object.freeze([...entries, { meta: {}, date: 99 }]);
  const expected = [...items].sort((a, b) => compare(a.meta.name, b.meta.name));
  const groups = sortedGroups(items, "title");
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].items, expected);
});

for (const dir of ["asc", "desc"]) {
  const mul = dir === "asc" ? 1 : -1;
  test("Big Picture owned title order " + dir, () => {
    const owned = [...entries, { meta: {}, date: 99 }];
    const expected = [...owned].sort((a, b) => mul * compare(a.meta.name, b.meta.name));
    const [section] = sortOwned(owned, "title", dir);
    assert.deepEqual(section.items, expected);
    assert.equal(section.total, owned.length);
  });

  test("local title order across movies, shows and missing titles " + dir, () => {
    const groups = [...titles, undefined].map((title, addedAt) => {
      const entry = { title, addedAt };
      return addedAt % 2
        ? { kind: "show", head: entry, episodes: [entry] }
        : { kind: "movie", entry, versions: [entry] };
    });
    const title = (group) => (group.head ?? group.entry).title;
    const expected = [...groups].sort((a, b) => mul * compare(title(a), title(b)));
    assert.deepEqual(sortGroups(Object.freeze(groups), "title", dir), expected);
    assert.deepEqual(sortGroups(groups, "added", "desc"), [...groups].reverse());
  });
}

test("curated lists preserve ties, nonnumeric title order and missing titles", () => {
  const items = Object.freeze([...titles, undefined].map((title, id) => ({ title, id })));
  assert.deepEqual(
    sortItems(items, "title"),
    [...items].sort((a, b) => compare(a.title, b.title)),
  );
  assert.equal(sortItems(items, "order"), items);
});
