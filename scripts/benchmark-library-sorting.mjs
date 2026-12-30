import assert from "node:assert/strict";
import { sortGroups, sortOwned, sortedGroups } from "../tests/helpers/library-sorting.mjs";

function measure(name, run, expected) {
  const samples = [];
  for (let i = 0; i < 9; i++) {
    const start = performance.now();
    const result = run();
    const elapsed = performance.now() - start;
    if (i >= 2) samples.push(elapsed);
    assert.ok(result.length === expected.length && result.every((item, j) => item === expected[j]));
  }
  samples.sort((a, b) => a - b);
  console.log(
    name,
    "median ms",
    samples[3].toFixed(3),
    "range",
    samples[0].toFixed(3),
    samples[6].toFixed(3),
  );
}

for (const count of [40, 5000]) {
  const names = ["Água", "zebra", "Amélie", "東京", "Amelie", "Øresund", "alpha"];
  const entries = Array.from({ length: count }, (_, i) => {
    const name = names[i % names.length] + " " + ((i * 7919) % count);
    return { meta: { name }, date: i };
  });
  const groups = entries.map(({ meta, date }) => {
    const entry = { title: meta.name, addedAt: date };
    return { kind: "movie", entry, versions: [entry] };
  });
  const expected = [...entries].sort((a, b) =>
    a.meta.name.localeCompare(b.meta.name, undefined, { sensitivity: "base" }),
  );
  measure("A-Z " + count, () => sortedGroups(entries, "title")[0].items, expected);
  measure("Big Picture " + count, () => sortOwned(entries, "title", "asc")[0].items, expected);
  measure(
    "Local " + count,
    () => sortGroups(groups, "title", "asc"),
    expected.map(({ date }) => groups[date]),
  );
}
