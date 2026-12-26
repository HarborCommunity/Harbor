import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const deps = fileURLToPath(new URL("../android-extension-compat/tools/deps.sh", import.meta.url));
const stage = fileURLToPath(new URL("../scripts/capstan-stage.mjs", import.meta.url));

function posixTools() {
  if (process.platform !== "win32") return "/bin";
  const git = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
  const tools = resolve((git.stdout ?? "").trim(), "../../../usr/bin");
  return git.status === 0 && existsSync(join(tools, "sh.exe")) ? tools : null;
}

const tools = posixTools();
const skip = tools ? false : "needs Git for Windows";

const UNZIP = 'for dir; do :; done; echo "main jar" > "$dir/dex-tools-v2.4.jar"';
const BSDTAR =
  'mkdir -p dex-tools-v2.4/lib; echo "main jar" > dex-tools-v2.4/lib/dex-tools-v2.4.jar';

/** A checkout whose downloads come from `curl`, a shell snippet that is given `$out` and `$name`. */
function checkout(t) {
  const root = mkdtempSync(join(tmpdir(), "capstan-recovery-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  const layer = join(root, "layer");
  for (const dir of [bin, join(layer, "tools")]) mkdirSync(dir, { recursive: true });
  copyFileSync(deps, join(layer, "tools", "deps.sh"));
  const stub = (name, body) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };

  const env = { ...process.env };
  const path = Object.keys(env).find((key) => key.toUpperCase() === "PATH");
  const inherited = env[path];
  delete env[path];
  env.PATH = [bin, tools, inherited].join(delimiter);

  const pins = [...readFileSync(deps, "utf8").matchAll(/\/([^/"]+)" \\\n +([0-9a-f]{64})$/gm)];
  stub(
    "sha256sum",
    `if grep -q good "$1"; then case "$1" in
${pins.map(([, file, sum]) => `  *${file}) echo "${sum}  $1" ;;`).join("\n")}
esac; else echo "0000  $1"; fi`,
  );

  return {
    layer,
    env,
    libs: () => readdirSync(join(layer, "libs")).filter((name) => name.endsWith(".jar")),
    read: (...path) => readFileSync(join(layer, ...path), "utf8").trim(),
    run({ curl = "", unzip = UNZIP, bsdtar = BSDTAR } = {}) {
      stub(
        "curl",
        `while [ "$1" != "-o" ]; do shift; done
out="$2"; name=$(basename "$2")
${curl}
echo good > "$out"`,
      );
      stub("unzip", unzip);
      stub("bsdtar", bsdtar);
      return spawnSync("sh", ["tools/deps.sh"], { cwd: layer, env, encoding: "utf8" });
    },
  };
}

test("a download that did not match its checksum is fetched again", { skip }, (t) => {
  const { run, read } = checkout(t);
  const bad = run({ curl: 'case "$name" in nanojson*) echo wrong > "$out"; exit 0 ;; esac' });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /nanojson.* does not match its pinned checksum/);

  const good = run();
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.equal(read("libs", "nanojson-e9d656d.jar"), "good");
});

test("a run killed during a download does not leave half a jar behind", { skip }, (t) => {
  const { run, read, libs } = checkout(t);
  run({ curl: 'case "$name" in gson*) echo half > "$out"; kill -9 $PPID; exit 1 ;; esac' });
  assert.deepEqual(libs(), []);
  assert.equal(run().status, 0);
  assert.equal(read("libs", "gson-2.11.0.jar"), "good");
});

test("an unzip that cannot read the archive gives way to bsdtar", { skip }, (t) => {
  const { run, layer } = checkout(t);
  const result = run({ unzip: "exit 9" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(readdirSync(join(layer, "tools", "dex-tools")), ["lib"]);
  assert.deepEqual(readdirSync(join(layer, "tools", "dex-tools", "lib")), ["dex-tools-v2.4.jar"]);
});

test("a jar of an older version does not stay on the class path", { skip }, (t) => {
  const { run, layer, libs } = checkout(t);
  mkdirSync(join(layer, "libs"));
  writeFileSync(join(layer, "libs", "gson-2.10.0.jar"), "old");
  assert.equal(run().status, 0);
  assert.deepEqual(
    libs().filter((name) => name.startsWith("gson")),
    ["gson-2.11.0.jar"],
  );
});

test("staging fetches the jars until deps.sh has finished with this list", { skip }, (t) => {
  const { layer, env } = checkout(t);
  const jdk = join(layer, "jdk");
  for (const dir of ["libs", "src", "tools/dex-tools/lib", "jdk/bin", "jdk/jmods"]) {
    mkdirSync(join(layer, dir), { recursive: true });
  }
  writeFileSync(join(jdk, "jmods", "java.base.jmod"), "");
  writeFileSync(join(jdk, "bin", process.platform === "win32" ? "jlink.exe" : "jlink"), "");
  writeFileSync(join(layer, "tools", "deps.sh"), "echo fetching jars; exit 1\n");
  writeFileSync(join(layer, "tools", "build.sh"), "echo building layer; exit 1\n");
  const build = () =>
    spawnSync(process.execPath, [stage], {
      env: { ...env, HARBOR_CAPSTAN_SRC: layer, HARBOR_CAPSTAN_JDK: jdk },
      encoding: "utf8",
    }).stdout;

  assert.match(build(), /^fetching jars$/m, "the folders are there, but the last run failed");
  copyFileSync(join(layer, "tools", "deps.sh"), join(layer, "libs", ".fetched"));
  assert.match(build(), /^building layer$/m);
  writeFileSync(join(layer, "libs", ".fetched"), "an older list");
  assert.match(build(), /^fetching jars$/m);
});
