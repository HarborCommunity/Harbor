import { createRequire } from "node:module";
import { copyFileSync, renameSync, readFileSync, writeFileSync } from "node:fs";

export function prepareWebTv(output) {
  // LG reserves the services directory for Luna services and omits it from web apps.
  renameSync(output + "/services", output + "/provider-icons");

  // Packaged TVs load assets from file://, where module script requests can fail CORS.
  // Keep lazy routes by loading Rollup's System.register chunks as classic scripts.
  const require = createRequire(import.meta.url);
  copyFileSync(require.resolve("systemjs/dist/s.min.js"), output + "/system.js");
  copyFileSync("node_modules/systemjs/LICENSE", output + "/systemjs-license.txt");
  const html = readFileSync(output + "/index.html", "utf8");
  const entry = html.match(
    /<script type="module"[^>]*src="(\.\/assets\/[^"]+\.js)"[^>]*><\/script>/,
  );
  if (!entry) throw new Error("Missing TV entry script");
  writeFileSync(
    output + "/index.html",
    html
      .replace(
        entry[0],
        `<script src="./system.js"></script>
<script>
  const createScript = System.createScript;
  System.createScript = function(url) {
    const script = createScript.call(this, url);
    if (url.startsWith("file:")) script.removeAttribute("crossorigin");
    return script;
  };
  window.addEventListener("DOMContentLoaded", () => System.import("${entry[1]}"));
</script>`,
      )
      .replaceAll('rel="stylesheet" crossorigin href="./', 'rel="stylesheet" href="./'),
  );
  for (const asset of ["icon.png", "largeIcon.png"]) {
    copyFileSync("webos/" + asset, output + "/" + asset);
  }
}
