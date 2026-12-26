import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { relative, join } from "node:path";
import { zipSync } from "fflate";
import { prepareWebTv } from "./web-tv.mjs";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const parts = version.split(".");
if (parts.length !== 3 || parts.some((s, i) => !/^\d+$/.test(s) || +s > (i === 2 ? 65535 : 255)))
  throw new Error("Unsupported Tizen widget version");

const output = "dist-tizen/app";
prepareWebTv(output);
const config = readFileSync("tizen/config.xml", "utf8").replace("@VERSION@", version);
writeFileSync(output + "/config.xml", config);

// Samsung distributor certificates are device-specific. Keep this an unsigned
// widget so users can sign it with their own profile in Tizen Studio.
const files = Object.create(null);
for (const file of readdirSync(output, { recursive: true, withFileTypes: true })) {
  if (!file.isFile()) continue;
  const path = join(file.parentPath, file.name);
  const name = relative(output, path).replaceAll("\\", "/");
  files[name] = readFileSync(path);
}
for (const name of ["index.html", "config.xml", "icon.png", "system.js"]) {
  if (!files[name]?.length) throw new Error("Missing Tizen widget file " + name);
}
const widget = `dist-tizen/Harbor-${version}-tizen-unsigned.wgt`;
writeFileSync(widget, zipSync(files, { level: 6 }));
console.log(
  `Built ${widget} (${Object.keys(files).length} files). Sign for your TV before installing.`,
);
