import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/pdfjs-assets.mjs", import.meta.url));

test("dev keeps identical PDF assets and restores stale, missing and extra files", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "harbor-pdfjs-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const source = join(cwd, "node_modules/pdfjs-dist");
  const out = join(cwd, "public/pdfjs");
  const stage = (...args) => execFileSync(process.execPath, [script, ...args], { cwd });
  for (const dir of ["cmaps", "standard_fonts", "legacy/build"])
    mkdirSync(join(source, dir), { recursive: true });
  writeFileSync(join(source, "cmaps/a"), "map");
  writeFileSync(join(source, "standard_fonts/b"), "font");
  writeFileSync(join(source, "legacy/build/pdf.worker.min.mjs"), "worker");
  stage("--dev");
  const worker = join(out, "pdf.worker.min.mjs");
  const map = join(out, "cmaps/a");
  const font = join(out, "standard_fonts/b");
  utimesSync(worker, 1, 1);
  const stamp = statSync(worker).mtimeMs;
  stage("--dev");
  assert.equal(statSync(worker).mtimeMs, stamp);
  writeFileSync(map, "bad");
  stage("--dev");
  assert.equal(readFileSync(map, "utf8"), "map");
  rmSync(font);
  stage("--dev");
  assert.equal(readFileSync(font, "utf8"), "font");
  writeFileSync(join(out, "cmaps/old"), "old");
  stage("--dev");
  assert(!existsSync(join(out, "cmaps/old")));
  writeFileSync(join(source, "legacy/build/pdf.worker.min.mjs"), "update");
  stage("--dev");
  assert.equal(readFileSync(worker, "utf8"), "update");
  utimesSync(worker, 1, 1);
  stage();
  assert.notEqual(statSync(worker).mtimeMs, stamp);
});
