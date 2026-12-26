import { builtinModules, createRequire } from "node:module";
import { build } from "vite";
import { cpSync, mkdirSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { prepareWebTv } from "./web-tv.mjs";
const require = createRequire(import.meta.url);
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const output = "dist-webos/app";
prepareWebTv(output);
writeFileSync(
  output + "/appinfo.json",
  JSON.stringify(
    {
      id: "app.harbor.tv",
      title: "Harbor",
      vendor: "Harbor Community",
      version,
      type: "web",
      main: "index.html",
      icon: "icon.png",
      largeIcon: "largeIcon.png",
      iconColor: "#111214",
      resolution: "1920x1080",
      disableBackHistoryAPI: true,
      requiredACG: [],
    },
    null,
    2,
  ),
);

// Bundle the pure JS WebSocket implementation. webos-service is provided by LG.
const service = "dist-webos/setup";
mkdirSync(service, { recursive: true });
for (const name of ["package.json", "services.json"]) {
  copyFileSync("webos/setup/" + name, service + "/" + name);
}
copyFileSync("webos/setup/service.cjs", service + "/service.js");
await build({
  configFile: false,
  publicDir: false,
  build: {
    outDir: service,
    emptyOutDir: false,
    target: "node12",
    lib: { entry: "webos/setup/discovery.mjs", formats: ["cjs"], fileName: () => "discovery.cjs" },
    rollupOptions: { external: builtinModules },
  },
});
const ws = require.resolve("ws/package.json").replace(/package\.json$/, "");
cpSync(ws, service + "/node_modules/ws", { recursive: true });
