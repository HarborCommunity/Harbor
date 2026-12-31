import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { cp, mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve("node_modules/pdfjs-dist");
const out = resolve("public/pdfjs");
const assets = new Map([
  ["cmaps", resolve(root, "cmaps")],
  ["standard_fonts", resolve(root, "standard_fonts")],
  ["pdf.worker.min.mjs", resolve(root, "legacy/build/pdf.worker.min.mjs")],
]);

// Desktop and phone dev servers can watch the same public directory. Avoid
// replacing their files on restart, but repair partial or modified copies.
function matches(dir, expected) {
  const entries = readdirSync(dir, { withFileTypes: true });
  if (entries.length !== expected.size) return false;
  return entries.every((entry) => {
    const source = expected.get(entry.name);
    if (!source) return false;
    const target = resolve(dir, entry.name);
    const stat = lstatSync(source);
    if (stat.isDirectory()) {
      return (
        entry.isDirectory() &&
        matches(target, new Map(readdirSync(source).map((name) => [name, resolve(source, name)])))
      );
    }
    return entry.isFile() && stat.isFile() && readFileSync(source).equals(readFileSync(target));
  });
}

if (
  !process.argv.includes("--dev") ||
  !lstatSync(out, { throwIfNoEntry: false })?.isDirectory() ||
  !matches(out, assets)
) {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const [name, source] of assets) {
    await cp(source, resolve(out, name), { recursive: true });
  }
}
