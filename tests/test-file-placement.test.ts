import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import test from "node:test";

const ROOT = join(import.meta.dirname, "..");
const SKIP = new Set(["node_modules", "target", "vendor", "dist", ".git"]);
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
// `pnpm test` runs only top-level tests ending .test.ts, .test.tsx or .test.mjs; RUNS mirrors that glob.
const RUNS = /^tests\/[^/]+\.test\.(ts|tsx|mjs)$/;

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (TEST_FILE.test(entry.name)) yield relative(ROOT, path).split(sep).join("/");
  }
}

test("every test file sits where pnpm test runs it", () => {
  const stray = ["src", "tests", "scripts", "harbor-core"]
    .flatMap((dir) => [...walk(join(ROOT, dir))])
    .filter((file) => !RUNS.test(file));
  assert.deepEqual(stray, [], "move these into tests/ so pnpm test runs them");
});
