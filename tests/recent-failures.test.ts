import assert from "node:assert/strict";
import test from "node:test";
import { recentFailures } from "../src/lib/recent-failures.ts";

test("a failed key counts as failed for a minute and may be asked again afterwards", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const failures = recentFailures();
  assert.equal(failures.has("a"), false);
  failures.add("a");
  t.mock.timers.tick(59_000);
  assert.equal(failures.has("a"), true);
  assert.equal(failures.has("b"), false);
  t.mock.timers.tick(1_000);
  assert.equal(failures.has("a"), false);
});

test("failures are forgotten on request, and the oldest go first when there are too many", () => {
  const failures = recentFailures(2);
  for (const key of ["a", "b", "c"]) failures.add(key);
  assert.deepEqual(
    ["a", "b", "c"].map((key) => failures.has(key)),
    [false, true, true],
  );
  failures.clear();
  assert.equal(failures.has("c"), false);
});
