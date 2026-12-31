import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  collect,
  DEFAULT_IO_CONCURRENCY,
  isLanguageBarrel,
  parseCatalog,
  run,
} from "../scripts/check-i18n.mjs";

async function withTempLocales(files, fn) {
  const dir = await mkdtemp(join(tmpdir(), "harbor-check-i18n-"));
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = join(dir, relPath);
      await mkdir(join(fullPath, ".."), { recursive: true });
      await writeFile(fullPath, content, "utf8");
    }
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function captureRun(argv, options) {
  const prevExitCode = process.exitCode;
  const origLog = console.log;
  const origError = console.error;
  const stdout = [];
  const stderr = [];
  console.log = (...args) => stdout.push(args.join(" "));
  console.error = (...args) => stderr.push(args.join(" "));
  try {
    process.exitCode = 0;
    const result = await run(argv, options);
    return {
      result,
      exitCode: process.exitCode,
      stdout: stdout.join("\n"),
      stderr: stderr.join("\n"),
    };
  } finally {
    console.log = origLog;
    console.error = origError;
    process.exitCode = prevExitCode;
  }
}

function makeVirtualFs(langs, leavesPerLang) {
  const files = new Map();
  const dirs = new Map();
  const topEntries = [];

  for (const lang of langs) {
    topEntries.push({ name: `${lang}.ts`, isFile: () => true });
    const imports = [];
    const spreads = [];
    const leafNames = [];
    for (let i = 0; i < leavesPerLang; i += 1) {
      const mod = `mod_${String(i).padStart(3, "0")}`;
      imports.push(`import ${mod} from "./${lang}/${mod}";`);
      spreads.push(`  ...${mod},`);
      leafNames.push(`${mod}.ts`);
      files.set(
        `${lang}/${mod}.ts`,
        `export default {\n  "key_${i} {n}": "${lang}_val_${i} {n}",\n};\n`,
      );
    }
    files.set(`${lang}.ts`, `${imports.join("\n")}\nexport default {\n${spreads.join("\n")}\n};\n`);
    dirs.set(lang, leafNames);
  }
  topEntries.push({ name: "ui-fallback.ts", isFile: () => true });
  topEntries.push({ name: "notes.txt", isFile: () => true });

  return { files, dirs, topEntries };
}

function createTrackedFs(virtualFs, { reverseRelease = false } = {}) {
  let inFlight = 0;
  let peakInFlight = 0;
  let totalOps = 0;
  const pending = [];

  function schedule(getValue) {
    totalOps += 1;
    inFlight += 1;
    if (inFlight > peakInFlight) peakInFlight = inFlight;
    return new Promise((resolve, reject) => {
      pending.push(() => {
        inFlight -= 1;
        try {
          resolve(getValue());
        } catch (err) {
          reject(err);
        }
      });
      if (pending.length === 1) {
        setImmediate(flushBatch);
      }
    });
  }

  function flushBatch() {
    const batch = pending.splice(0, pending.length);
    if (reverseRelease) batch.reverse();
    for (const done of batch) done();
  }

  const root = "__virtual_locales__";
  const fs = {
    readdir(targetPath, opts) {
      const rel = targetPath
        .slice(root.length)
        .replace(/^[/\\]+/, "")
        .replaceAll("\\", "/");
      return schedule(() => {
        if (!rel)
          return opts?.withFileTypes
            ? virtualFs.topEntries
            : virtualFs.topEntries.map((e) => e.name);
        if (!virtualFs.dirs.has(rel)) {
          const err = new Error(`ENOENT: ${rel}`);
          err.code = "ENOENT";
          throw err;
        }
        return virtualFs.dirs.get(rel);
      });
    },
    readFile(targetPath) {
      const rel = targetPath
        .slice(root.length)
        .replace(/^[/\\]+/, "")
        .replaceAll("\\", "/");
      return schedule(() => {
        if (!virtualFs.files.has(rel)) {
          const err = new Error(`ENOENT: ${rel}`);
          err.code = "ENOENT";
          throw err;
        }
        return virtualFs.files.get(rel);
      });
    },
  };

  return {
    root,
    fs,
    stats: () => ({ inFlight, peakInFlight, totalOps }),
  };
}

test("globally bounds concurrent I/O across all languages and leaves", async () => {
  const virtualFs = makeVirtualFs(["en", "de", "es", "fr", "pt", "ja"], 20);

  // Explicit small cap: peak in-flight must hit and never exceed 4 across 120+ reads.
  const trackedSmall = createTrackedFs(virtualFs);
  const resSmall = await collect({
    localesDir: trackedSmall.root,
    fs: trackedSmall.fs,
    concurrency: 4,
  });
  assert.equal(resSmall.defects.length, 0);
  assert.equal(resSmall.languages.length, 6);
  assert.equal(trackedSmall.stats().inFlight, 0);
  assert.ok(trackedSmall.stats().totalOps > 120);
  assert.equal(trackedSmall.stats().peakInFlight, 4);

  // Default global cap across concurrent collect() calls must never exceed DEFAULT_IO_CONCURRENCY.
  const trackedDefault = createTrackedFs(virtualFs);
  await Promise.all([
    collect({ localesDir: trackedDefault.root, fs: trackedDefault.fs }),
    collect({ localesDir: trackedDefault.root, fs: trackedDefault.fs }),
  ]);
  assert.equal(trackedDefault.stats().inFlight, 0);
  assert.ok(trackedDefault.stats().peakInFlight <= DEFAULT_IO_CONCURRENCY);
  assert.equal(trackedDefault.stats().peakInFlight, DEFAULT_IO_CONCURRENCY);

  // Concurrency of 1 must never deadlock.
  const trackedSerial = createTrackedFs(virtualFs);
  const resSerial = await collect({
    localesDir: trackedSerial.root,
    fs: trackedSerial.fs,
    concurrency: 1,
  });
  assert.equal(resSerial.defects.length, 0);
  assert.equal(trackedSerial.stats().peakInFlight, 1);
});

test("preserves exact ordering, shadowing, and diagnostics under out-of-order async completion", async () => {
  const virtualFs = {
    topEntries: [
      { name: "fr.ts", isFile: () => true },
      { name: "en.ts", isFile: () => true },
      { name: "es.ts", isFile: () => true },
      { name: "ui-fallback.ts", isFile: () => true },
    ],
    files: new Map([
      [
        "en.ts",
        [
          'import a from "./en/a";',
          'import b from "./en/b";',
          "export default {",
          "  ...a,",
          "  ...b,",
          "};",
        ].join("\n"),
      ],
      ["en/a.ts", 'export default {\n  "app.title": "Hello {name}",\n  "shared": "from-a",\n};\n'],
      ["en/b.ts", 'export default {\n  "shared": "from-b",\n};\n'],
      [
        "es.ts",
        [
          'import a from "./es/a";',
          'import b from "./es/b";',
          "export default {",
          "  ...a,",
          "  ...b,",
          "};",
        ].join("\n"),
      ],
      [
        "es/a.ts",
        'export default {\n  "app.title": "Hola {wrong}",\n  "shared": "es-a",\n  "only_es": "uno",\n};\n',
      ],
      ["es/b.ts", 'export default {\n  "shared": "es-b",\n};\n'],
      ["fr.ts", ['import a from "./fr/a";', "export default {", "  ...a,", "};"].join("\n")],
      ["fr/a.ts", 'export default {\n  "app.title": "Bonjour {name}",\n  "only_fr": "un",\n};\n'],
    ]),
    dirs: new Map([
      ["en", ["a.ts", "b.ts"]],
      ["es", ["a.ts", "b.ts", "orphan.ts"]],
      ["fr", ["a.ts"]],
    ]),
  };

  const serialTracked = createTrackedFs(virtualFs, { reverseRelease: false });
  const reverseTracked = createTrackedFs(virtualFs, { reverseRelease: true });

  const serial = await collect({
    localesDir: serialTracked.root,
    fs: serialTracked.fs,
    concurrency: 1,
  });
  const reversed = await collect({
    localesDir: reverseTracked.root,
    fs: reverseTracked.fs,
    concurrency: 8,
  });

  assert.deepEqual(reversed.languages, ["en", "es", "fr"]);
  assert.deepEqual(reversed.defects, serial.defects);
  assert.deepEqual(reversed.hygiene, serial.hygiene);
  assert.deepEqual(reversed.coverage, serial.coverage);
  assert.equal(reversed.loaded.get("en").table.get("shared").value, "from-b");
  assert.equal(reversed.loaded.get("es").table.get("shared").value, "es-b");
  assert.deepEqual(reversed.hygiene, [
    'en: "shared" is defined in en/a.ts and again in en/b.ts',
    'es: "shared" is defined in es/a.ts and again in es/b.ts',
  ]);
  assert.deepEqual(reversed.defects, [
    "es: es/orphan.ts exists on disk but is never spread into es.ts",
    'es/a.ts:2: placeholders [wrong] do not match source [name] for "app.title"',
  ]);
});

test("expands nested spreads in source order and diagnoses cycles without skipping shared files", async () => {
  await withTempLocales(
    {
      "en.ts": 'import topic from "./en/topic"; export default { ...topic };',
      "en/topic.ts": 'import leaf from "./leaf"; export default { ...leaf };',
      "en/leaf.ts": 'export default { "app.title": "Hello {name}" };',
      "fr.ts": 'import topic from "./fr/topic"; export default { ...topic };',
      "fr/topic.ts": [
        'import leaf from "./leaf";',
        'import unused from "./unused";',
        'export default { shared: "before", ...leaf, shared: "after", ...leaf, ...unknown };',
      ].join("\n"),
      "fr/leaf.ts": [
        'import topic from "../fr/topic.ts";',
        'export default { ...topic, shared: "leaf", "app.title": "Salut {wrong}" };',
      ].join("\n"),
      "fr/unused.ts": "export default {};",
    },
    async (localesDir) => {
      const result = await collect({ localesDir, concurrency: 1 });
      assert.equal(result.loaded.get("fr").table.get("shared").value, "leaf");
      assert.deepEqual(result.hygiene, [
        'fr: "shared" is defined in fr/topic.ts and again in fr/leaf.ts',
        'fr: "shared" is defined in fr/leaf.ts and again in fr/topic.ts',
        'fr: "shared" is defined in fr/topic.ts and again in fr/leaf.ts',
        'fr: "app.title" is defined in fr/leaf.ts and again in fr/leaf.ts',
      ]);
      assert.deepEqual(result.defects, [
        "fr/leaf.ts:2: cyclic spread: fr/topic.ts -> fr/leaf.ts -> fr/topic.ts",
        "fr/topic.ts: spread of unknown has no matching import",
        "fr: fr/unused.ts exists on disk but is never spread into fr.ts",
        'fr/leaf.ts:2: placeholders [wrong] do not match source [name] for "app.title"',
      ]);
    },
  );
});

test("reports all defect categories, CLI output modes, and strict/max-missing exit codes", async () => {
  await withTempLocales(
    {
      "ui-fallback.ts": 'export default { "ignored": "yes" };\n',
      "en.ts": ['import base from "./en/base";', "export default {", "  ...base,", "};"].join("\n"),
      "en/base.ts": [
        "export default {",
        '  "app.greet": "Hello {user} ({count})",',
        '  "dup": "first",',
        '  "dup": "second",',
        "};",
      ].join("\n"),
      "fr.ts": [
        'import base from "./fr/base";',
        "export default {",
        "  ...base,",
        "  ...missingSpread,",
        "};",
      ].join("\n"),
      "fr/base.ts": [
        "export default {",
        '  "app.greet": "Salut {user}",',
        '  "app.missingDot": "Absent de en",',
        '  "bad\tkey": "has tab",',
        '  "brace {{name}}": "value {{name}}",',
        '  "{n} items#one": "{n} element",',
        '  "Plain {a} {b}": "Texte {b} {a}",',
        '  "Broken {a} {b}": "Texte {a}",',
        "};",
      ].join("\n"),
      "fr/unused.ts": 'export default { "orphan": "x" };\n',
      "xx.ts": [
        "export default {",
        '  "{n} items#one": "{n} item",',
        '  "Plain {a} {b}": "XX {a} {b}",',
        "};",
      ].join("\n"),
    },
    async (localesDir) => {
      // Default mode succeeds (exitCode 0) even when defects exist.
      const def = await captureRun([], { localesDir });
      assert.equal(def.exitCode, 0);
      assert.equal(def.stderr, "");
      assert.match(def.stdout, /Catalogs: en 2, fr 7, xx 2/);
      assert.match(def.stdout, /8 defects:/);
      assert.match(def.stdout, /1 shadowed duplicate keys/);

      // --list-missing outputs missing keys per language in sorted order.
      const listed = await captureRun(["--list-missing"], { localesDir });
      assert.equal(listed.exitCode, 0);
      assert.match(listed.stdout, /xx missing 4:/);
      assert.match(listed.stdout, /"Broken \{a\} \{b\}"/);

      // Exact defect ordering and wording.
      assert.deepEqual(def.result.defects, [
        "fr.ts: spread of missingSpread has no matching import",
        "fr: fr/unused.ts exists on disk but is never spread into fr.ts",
        'fr/base.ts:2: placeholders [user] do not match source [count,user] for "app.greet"',
        'fr/base.ts:3: dot-style key is absent from en.ts: "app.missingDot"',
        'fr/base.ts:4: key holds a tab so no call site can ever match it: "bad\\tkey"',
        'fr/base.ts:5: doubled brace never interpolates and leaves a literal brace: "brace {{name}}"',
        'fr/base.ts:8: placeholders [a] do not match source [a,b] for "Broken {a} {b}"',
        'xx.ts:2: plural variant key in a language with no plural rule: "{n} items#one"',
      ]);

      // --strict fails with exitCode 1 when defects exist.
      const strict = await captureRun(["--strict"], { localesDir });
      assert.equal(strict.exitCode, 1);
      assert.equal(strict.stderr, "check-i18n: 8 defects and --strict was set.");

      // --max-missing=0 fails when totalMissing > 0; high threshold passes.
      const maxFail = await captureRun(["--max-missing=0"], { localesDir });
      assert.equal(maxFail.exitCode, 1);
      assert.match(maxFail.stderr, /missing keys exceeds --max-missing=0\./);

      const maxPass = await captureRun(["--max-missing=100"], { localesDir });
      assert.equal(maxPass.exitCode, 0);
      assert.equal(maxPass.stderr, "");

      // --json with --list-missing and --list-duplicates returns structured parity data.
      const jsonRun = await captureRun(["--json", "--list-missing", "--list-duplicates"], {
        localesDir,
      });
      assert.equal(jsonRun.exitCode, 0);
      const parsed = JSON.parse(jsonRun.stdout);
      assert.deepEqual(parsed.languages, ["en", "fr", "xx"]);
      assert.deepEqual(parsed.defects, def.result.defects);
      assert.deepEqual(parsed.duplicates, [
        'en: "dup" is defined in en/base.ts and again in en/base.ts',
      ]);
      assert.ok(Array.isArray(parsed.coverage[0].keys));
    },
  );
});

test("strict mode exits 0 when only shadowed duplicates exist and reports missing en.ts", async () => {
  await withTempLocales(
    {
      "en.ts": 'export default {\n  "k": "one",\n  "k": "two",\n};\n',
      "de.ts": 'export default {\n  "k": "zwei",\n};\n',
    },
    async (localesDir) => {
      const strictClean = await captureRun(["--strict", "--list-duplicates"], { localesDir });
      assert.equal(strictClean.exitCode, 0);
      assert.equal(strictClean.stderr, "");
      assert.match(strictClean.stdout, /No defects\./);
      assert.match(strictClean.stdout, /en: "k" is defined in en\.ts and again in en\.ts/);
    },
  );

  await withTempLocales(
    {
      "de.ts": 'export default {\n  "app.only": "wert",\n};\n',
    },
    async (localesDir) => {
      const noEn = await captureRun(["--strict"], { localesDir });
      assert.equal(noEn.exitCode, 1);
      assert.deepEqual(noEn.result.defects, [
        "en.ts is required as the source catalog for dot-style keys",
        'de.ts:2: dot-style key is absent from en.ts: "app.only"',
      ]);
    },
  );
});

test("parseCatalog handles malformed syntax, escapes, comments, and edge cases", () => {
  assert.deepEqual(parseCatalog(""), { entries: [], spreads: [], imports: new Map() });
  assert.equal(isLanguageBarrel("en.ts"), true);
  assert.equal(isLanguageBarrel("ui-fallback.ts"), false);
  assert.equal(isLanguageBarrel("readme.md"), false);

  // Unclosed string at newline recovers and preserves exact line numbers.
  const unclosed = parseCatalog('const x = {\n  "unclosed\n  "ok": "val",\n};\n');
  assert.deepEqual(unclosed.entries, [{ key: "ok", value: "val", line: 3 }]);

  // Unclosed string with trailing backslash at EOF and unclosed block comment do not hang.
  assert.deepEqual(parseCatalog('const x = { "eof\\').entries, []);
  assert.deepEqual(parseCatalog('const x = { /* unclosed comment\n  "a": "b" };').entries, []);

  assert.equal(parseCatalog('import import from from "./a";').imports.get("from"), "./a");

  // Overlapping imports, nested objects, arrays, and comments.
  const structured = parseCatalog(
    [
      'import import from "./self";',
      'import import valid from "./valid";',
      'import { named } from "./ignored";',
      'import "./side-effect";',
      "const catalog = {",
      "  /* multiline",
      "     comment */",
      '  "plural": ["one", "other"],',
      '  "nested": { "skip": "me" },',
      "  .",
      "  .",
      "  .",
      "  .",
      "  valid,",
      '  "esc": "a\\nb\\t\\x41\\u0042\\u{1F600}\\q",',
      '  "crlf": "ok",',
      "};",
    ].join("\r\n"),
  );
  assert.equal(structured.imports.get("import"), "./self");
  assert.equal(structured.imports.get("valid"), "./valid");
  assert.equal(structured.imports.has("named"), false);
  assert.deepEqual(structured.spreads, [{ name: "valid", line: 11 }]);
  assert.deepEqual(structured.entries, [
    { key: "esc", value: "a\nb\tAB\u{1F600}q", line: 15 },
    { key: "crlf", value: "ok", line: 16 },
  ]);

  // Malformed unicode code-point escape throws RangeError cleanly.
  assert.throws(() => parseCatalog('const x = { "bad": "\\u{}" };'), RangeError);
  assert.throws(() => parseCatalog('const x = { "bad": "\\u{zzzz}" };'), RangeError);
});

test("a failed catalog drains queued reads before returning to its caller", async () => {
  const files = makeVirtualFs(["en", "de", "fr"], 40);
  files.files.delete("en/mod_000.ts");
  const tracked = createTrackedFs(files);
  const options = { localesDir: tracked.root, fs: tracked.fs };
  await assert.rejects(collect(options), { code: "ENOENT" });
  assert.equal(tracked.stats().peakInFlight, DEFAULT_IO_CONCURRENCY);
  assert.equal(tracked.stats().inFlight, 0);
  assert.equal(tracked.stats().totalOps, 1 + 3 + 3 * 40);
});

test("missing leaf import rejects with ENOENT without wedging the global I/O limiter", async () => {
  await withTempLocales(
    {
      "en.ts": 'import ghost from "./en/ghost";\nexport default {\n  ...ghost,\n};\n',
    },
    async (localesDir) => {
      await assert.rejects(() => collect({ localesDir }), { code: "ENOENT" });
    },
  );

  // Subsequent collect() on the same global limiter succeeds cleanly.
  await withTempLocales(
    {
      "en.ts": 'export default { "ok": "yes" };\n',
      "es.ts": 'export default { "ok": "si" };\n',
    },
    async (localesDir) => {
      const ok = await collect({ localesDir });
      assert.deepEqual(ok.defects, []);
      assert.deepEqual(ok.languages, ["en", "es"]);
      const json = JSON.parse((await captureRun(["--json"], { localesDir })).stdout);
      assert.equal(json.duplicates, 0);
      assert.ok(json.coverage.every((row) => !("keys" in row)));
    },
  );
});
