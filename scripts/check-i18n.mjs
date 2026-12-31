import { readFile, readdir } from "node:fs/promises";
import { resolve, join, posix } from "node:path";
import { pathToFileURL } from "node:url";

const LOCALES_DIR = resolve("src/lib/i18n/locales");
const DEFAULT_IO_CONCURRENCY = 32;
const SOURCE_LANG = "en";
const PLURAL_LANGS = {
  ar: true,
  de: true,
  es: true,
  fr: true,
  hi: true,
  id: true,
  it: true,
  ja: true,
  ko: true,
  pl: true,
  pt: true,
  ru: true,
  tr: true,
  vi: true,
  zh: true,
};
const VARIANT_SUFFIX = /#(?:one|few|many)$/;
const DOT_KEY = /^[a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)+$/;
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;
const SEP = String.fromCharCode(1);

const SIMPLE_ESCAPES = new Map([
  ["n", String.fromCharCode(10)],
  ["t", String.fromCharCode(9)],
  ["r", String.fromCharCode(13)],
  ["b", String.fromCharCode(8)],
  ["f", String.fromCharCode(12)],
  ["v", String.fromCharCode(11)],
  ["0", String.fromCharCode(0)],
]);

function createConcurrencyLimiter(limit) {
  const max = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : DEFAULT_IO_CONCURRENCY;
  let active = 0;
  const queue = [];
  let head = 0;

  function drain() {
    while (active < max && head < queue.length) {
      const next = queue[head];
      queue[head] = undefined;
      head += 1;
      if (head === queue.length) {
        queue.length = 0;
        head = 0;
      }
      next();
    }
  }

  return function limitIo(task) {
    return new Promise((resolvePromise, rejectPromise) => {
      const runTask = () => {
        active += 1;
        Promise.resolve()
          .then(task)
          .then(
            (value) => {
              active -= 1;
              drain();
              resolvePromise(value);
            },
            (err) => {
              active -= 1;
              drain();
              rejectPromise(err);
            },
          );
      };
      if (active < max) {
        runTask();
      } else {
        queue.push(runTask);
      }
    });
  };
}

// Share one process-wide I/O cap so parallel language and leaf reads stay well below OS FD limits.
const defaultIoLimiter = createConcurrencyLimiter(DEFAULT_IO_CONCURRENCY);

function resolveIoOptions(options = {}) {
  const localesDir = options.localesDir ?? LOCALES_DIR;
  const fsApi = {
    readFile: options.fs?.readFile ?? readFile,
    readdir: options.fs?.readdir ?? readdir,
  };
  const limitIo =
    options.concurrency === undefined
      ? defaultIoLimiter
      : createConcurrencyLimiter(options.concurrency);
  return { localesDir, fsApi, limitIo };
}

function hasTab(text) {
  return text.indexOf(String.fromCharCode(9)) !== -1;
}

function hasDoubleBrace(text) {
  return text.includes("{{") || text.includes("}}");
}

function unescapeString(raw) {
  if (raw.indexOf("\\") === -1) return raw;
  let out = "";
  let i = 0;
  const n = raw.length;
  while (i < n) {
    const slash = raw.indexOf("\\", i);
    if (slash === -1) {
      out += raw.slice(i);
      break;
    }
    if (slash > i) out += raw.slice(i, slash);
    const next = raw[slash + 1];
    if (next === undefined) {
      out += "\\";
      break;
    }
    if (next === "u" && raw[slash + 2] === "{") {
      const end = raw.indexOf("}", slash + 3);
      if (end !== -1) {
        out += String.fromCodePoint(Number.parseInt(raw.slice(slash + 3, end), 16));
        i = end + 1;
        continue;
      }
    }
    if (next === "u" && /^[0-9a-fA-F]{4}$/.test(raw.slice(slash + 2, slash + 6))) {
      out += String.fromCharCode(Number.parseInt(raw.slice(slash + 2, slash + 6), 16));
      i = slash + 6;
      continue;
    }
    if (next === "x" && /^[0-9a-fA-F]{2}$/.test(raw.slice(slash + 2, slash + 4))) {
      out += String.fromCharCode(Number.parseInt(raw.slice(slash + 2, slash + 4), 16));
      i = slash + 4;
      continue;
    }
    out += SIMPLE_ESCAPES.has(next) ? SIMPLE_ESCAPES.get(next) : next;
    i = slash + 2;
  }
  return out;
}

function isIdentStart(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36;
}

function isIdentPart(code) {
  return isIdentStart(code) || (code >= 48 && code <= 57);
}

function scanCatalog(sourceRaw) {
  const src = sourceRaw.includes("\r") ? sourceRaw.replaceAll("\r\n", "\n") : sourceRaw;
  const n = src.length;
  const members = [];
  const imports = new Map();

  let depth = 0;
  let line = 1;
  let i = 0;

  // Single-pass state machine matching the original token scan without allocating token arrays.
  // At depth zero, remember how much of a default import matched. A malformed
  // import may overlap the next one, so keep a possible second start alive.
  // At depth one, a key waits for a colon and a string, or three dots introduce
  // a spread. Retain the last three dot positions for its diagnostic line.
  // Braces reset both partial matches. Nested object entries are ignored.
  let importStage = 0; // 0: none, 1: after "import", 2: after name, 3: after "from"
  let importName = "";
  let keyPending = null; // { value, line, sawColon }
  let dotCount = 0;
  let dotLine1 = 0;
  let dotLine2 = 0;
  let dotLine3 = 0;

  const resetTop = () => {
    importStage = 0;
    importName = "";
  };
  const resetEntry = () => {
    keyPending = null;
    dotCount = 0;
  };

  while (i < n) {
    const code = src.charCodeAt(i);
    if (code === 10) {
      line += 1;
      i += 1;
      continue;
    }
    if (code === 32 || code === 9 || code === 13) {
      i += 1;
      continue;
    }
    // Line comment
    if (code === 47 && src.charCodeAt(i + 1) === 47) {
      const nl = src.indexOf("\n", i + 2);
      if (nl === -1) break;
      i = nl;
      continue;
    }
    // Block comment
    if (code === 47 && src.charCodeAt(i + 1) === 42) {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      let nl = src.indexOf("\n", i + 2);
      while (nl !== -1 && nl < stop) {
        line += 1;
        nl = src.indexOf("\n", nl + 1);
      }
      i = stop;
      continue;
    }
    // String literal (' or ")
    if (code === 34 || code === 39) {
      const startLine = line;
      let j = i + 1;
      let hasEscape = false;
      let closed = false;
      while (j < n) {
        const d = src.charCodeAt(j);
        if (d === 92) {
          hasEscape = true;
          j += 2;
          continue;
        }
        if (d === code) {
          closed = true;
          break;
        }
        if (d === 10) break;
        j += 1;
      }
      if (!closed) {
        i += 1;
        continue;
      }
      const raw = src.slice(i + 1, j);
      const val = hasEscape ? unescapeString(raw) : raw;
      i = j + 1;

      if (depth === 0) {
        if (importStage === 3) {
          imports.set(importName, val);
        }
        resetTop();
      } else if (depth === 1) {
        dotCount = 0;
        if (keyPending && keyPending.sawColon) {
          members.push({ key: keyPending.value, value: val, line: keyPending.line });
          keyPending = null;
        } else {
          keyPending = { value: val, line: startLine, sawColon: false };
        }
      }
      continue;
    }
    if (code === 123) {
      // '{'
      depth += 1;
      resetTop();
      resetEntry();
      i += 1;
      continue;
    }
    if (code === 125) {
      // '}'
      depth -= 1;
      resetTop();
      resetEntry();
      i += 1;
      continue;
    }
    if (code === 58) {
      // ':'
      if (depth === 1 && keyPending && !keyPending.sawColon) {
        keyPending.sawColon = true;
      } else {
        resetEntry();
      }
      resetTop();
      i += 1;
      continue;
    }
    if (code === 46) {
      // '.'
      if (depth === 1) {
        if (dotCount === 0) dotLine1 = line;
        else if (dotCount === 1) dotLine2 = line;
        else if (dotCount === 2) dotLine3 = line;
        else {
          dotLine1 = dotLine2;
          dotLine2 = dotLine3;
          dotLine3 = line;
        }
        dotCount += 1;
        keyPending = null;
      }
      resetTop();
      i += 1;
      continue;
    }
    if (code === 44 || code === 91) {
      // ',' or '['
      resetTop();
      resetEntry();
      i += 1;
      continue;
    }
    if (isIdentStart(code)) {
      let j = i + 1;
      while (j < n && isIdentPart(src.charCodeAt(j))) j += 1;
      const ident = src.slice(i, j);
      i = j;
      if (depth === 0) {
        if (importStage === 2 && ident === "from") {
          importStage = 3;
        } else if (importStage === 3 && importName === "import" && ident === "from") {
          // An overlapping import can start at the second token in malformed input.
          importName = "from";
        } else if (importStage === 1 || (importStage === 2 && importName === "import")) {
          importName = ident;
          importStage = 2;
        } else if (ident === "import") {
          importStage = 1;
          importName = "";
        } else {
          resetTop();
        }
      } else if (depth === 1) {
        if (dotCount >= 3) {
          members.push({ name: ident, line: dotLine1 });
          resetEntry();
        } else {
          dotCount = 0;
          keyPending = { value: ident, line, sawColon: false };
        }
      }
      continue;
    }
    i += 1;
  }
  return { members, imports };
}

export function parseCatalog(sourceRaw) {
  const { members, imports } = scanCatalog(sourceRaw);
  return {
    entries: members.filter((member) => "key" in member),
    spreads: members.filter((member) => "name" in member),
    imports,
  };
}

function placeholderSig(value) {
  const str = String(value);
  if (str.indexOf("{") === -1) return "";
  PLACEHOLDER.lastIndex = 0;
  const found = [];
  let m;
  while ((m = PLACEHOLDER.exec(str))) found.push(m[1]);
  if (found.length <= 1) return found[0] ?? "";
  found.sort();
  return found.join(SEP);
}

function placeholders(value) {
  const str = String(value);
  if (str.indexOf("{") === -1) return [];
  PLACEHOLDER.lastIndex = 0;
  return [...str.matchAll(PLACEHOLDER)].map((m) => m[1]).sort();
}

// Callers may remove a temporary catalog as soon as collect rejects. Wait for
// sibling reads and report the first failure in catalog order.
async function readBatch(tasks) {
  const results = await Promise.allSettled(tasks);
  return results.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
}

async function loadLanguage(lang, io) {
  const root = `${lang}.ts`;
  const files = new Map();
  const declared = new Set();

  // Read each module once, without waiting on a previously scheduled ancestor.
  async function load(file) {
    if (files.has(file)) return;
    files.set(file, null);
    const raw = await io.limitIo(() => io.fsApi.readFile(join(io.localesDir, file), "utf8"));
    const { members, imports } = scanCatalog(raw);
    files.set(file, members);
    const children = [];
    for (const member of members) {
      if (!("name" in member)) continue;
      const spec = imports.get(member.name);
      if (!spec) continue;
      const path = posix.join(posix.dirname(file), spec).replace(/\.ts$/, "");
      declared.add(path);
      member.target = `${path}.ts`;
      children.push(load(member.target));
    }
    await readBatch(children);
  }
  await load(root);

  // Replay every spread at its exact position, including repeated imports.
  const table = new Map();
  const duplicates = [];
  const unresolved = new Set();
  const stack = [];
  function expand(file) {
    stack.push(file);
    for (const member of files.get(file)) {
      if ("name" in member) {
        const { name, line, target } = member;
        if (!target) {
          unresolved.add(`${file}: spread of ${name} has no matching import`);
        } else if (stack.includes(target)) {
          const cycle = [...stack.slice(stack.indexOf(target)), target];
          unresolved.add(`${file}:${line}: cyclic spread: ${cycle.join(" -> ")}`);
        } else {
          expand(target);
        }
        continue;
      }
      const first = table.get(member.key);
      if (first) duplicates.push({ key: member.key, first: first.file, again: file });
      table.set(member.key, { ...member, file });
    }
    stack.pop();
  }
  expand(root);
  return { lang, table, duplicates, declared, unresolved };
}

// Shared catalogs such as ui-fallback.ts sit beside the language barrels but are not languages.
export function isLanguageBarrel(name) {
  return name.endsWith(".ts") && !name.endsWith("-fallback.ts");
}

async function discoverLanguages(io) {
  const names = (await io.limitIo(() => io.fsApi.readdir(io.localesDir, { withFileTypes: true })))
    .filter((e) => e.isFile() && isLanguageBarrel(e.name))
    .map((e) => e.name.slice(0, -3));
  return names.sort((a, b) =>
    a === SOURCE_LANG ? -1 : b === SOURCE_LANG ? 1 : a.localeCompare(b),
  );
}

async function orphanLeaves(lang, declared, io) {
  let listing;
  try {
    listing = await io.limitIo(() => io.fsApi.readdir(join(io.localesDir, lang)));
  } catch {
    return [];
  }
  return listing
    .filter((f) => f.endsWith(".ts"))
    .map((f) => `${lang}/${f.slice(0, -3)}`)
    .filter((name) => !declared.has(name));
}

async function collect(options = {}) {
  const io = resolveIoOptions(options);
  const languages = await discoverLanguages(io);
  const loadedEntries = await readBatch(
    languages.map(async (lang) => [lang, await loadLanguage(lang, io)]),
  );
  const loaded = new Map(loadedEntries);
  const orphanLists = await readBatch(
    languages.map((lang) => orphanLeaves(lang, loaded.get(lang).declared, io)),
  );
  const source = loaded.get(SOURCE_LANG);
  const sourcePlaceholderSig = new Map();
  if (source) {
    for (const [k, entry] of source.table) {
      if (entry.value.includes("{")) sourcePlaceholderSig.set(k, placeholderSig(entry.value));
    }
  }
  const defects = [];
  const hygiene = [];
  if (!source)
    defects.push(`${SOURCE_LANG}.ts is required as the source catalog for dot-style keys`);

  for (let li = 0; li < languages.length; li += 1) {
    const lang = languages[li];
    const state = loaded.get(lang);
    defects.push(...state.unresolved);
    for (const name of orphanLists[li]) {
      defects.push(`${lang}: ${name}.ts exists on disk but is never spread into ${lang}.ts`);
    }
    for (const [key, entry] of state.table) {
      const where = `${entry.file}:${entry.line}`;
      if (hasTab(key)) {
        defects.push(
          `${where}: key holds a tab so no call site can ever match it: ${JSON.stringify(key)}`,
        );
        continue;
      }
      if (hasDoubleBrace(key) || hasDoubleBrace(entry.value)) {
        defects.push(
          `${where}: doubled brace never interpolates and leaves a literal brace: ${JSON.stringify(key)}`,
        );
      }
      if (lang === SOURCE_LANG) continue;
      const hasVariant = key.includes("#") && VARIANT_SUFFIX.test(key);
      const base = hasVariant ? key.replace(VARIANT_SUFFIX, "") : key;
      if (hasVariant && !(lang in PLURAL_LANGS)) {
        defects.push(
          `${where}: plural variant key in a language with no plural rule: ${JSON.stringify(key)}`,
        );
        continue;
      }
      let expectedSig;
      let expectedSourceValue = base;
      if (base.includes(".") && DOT_KEY.test(base)) {
        const src = source && source.table.get(base);
        if (!src) {
          defects.push(
            `${where}: dot-style key is absent from ${SOURCE_LANG}.ts: ${JSON.stringify(base)}`,
          );
          continue;
        }
        expectedSig = sourcePlaceholderSig.get(base) ?? "";
        expectedSourceValue = src.value;
      } else {
        expectedSig = placeholderSig(base);
      }
      const actualSig = placeholderSig(entry.value);
      if (expectedSig !== actualSig) {
        const expected = placeholders(expectedSourceValue);
        const actual = placeholders(entry.value);
        defects.push(
          `${where}: placeholders [${actual}] do not match source [${expected}] for ${JSON.stringify(base)}`,
        );
      }
    }
    for (const dup of state.duplicates) {
      hygiene.push(
        `${lang}: ${JSON.stringify(dup.key)} is defined in ${dup.first} and again in ${dup.again}`,
      );
    }
  }

  const translated = languages.filter((l) => l !== SOURCE_LANG);
  const clean = new Map();
  for (const lang of translated) {
    const keys = new Set();
    for (const key of loaded.get(lang).table.keys()) {
      if (hasTab(key)) continue;
      if (VARIANT_SUFFIX.test(key)) continue;
      keys.add(key);
    }
    clean.set(lang, keys);
  }
  const union = new Set();
  for (const keys of clean.values()) for (const key of keys) union.add(key);
  const coverage = translated.map((lang) => {
    const keys = clean.get(lang);
    const missing = [...union].filter((key) => !keys.has(key)).sort();
    const pct = union.size ? ((union.size - missing.length) / union.size) * 100 : 100;
    return { lang, have: keys.size, missing, pct };
  });

  return { languages, loaded, defects, hygiene, coverage, union };
}

async function run(argv, options = {}) {
  const strict = argv.includes("--strict");
  const asJson = argv.includes("--json");
  const listMissing = argv.includes("--list-missing");
  const listDuplicates = argv.includes("--list-duplicates");
  const maxArg = argv.find((a) => a.startsWith("--max-missing="));
  const maxMissing = maxArg ? Number.parseInt(maxArg.slice("--max-missing=".length), 10) : null;

  const { languages, loaded, defects, hygiene, coverage, union } = await collect(options);
  const totalMissing = coverage.reduce((sum, c) => sum + c.missing.length, 0);

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          languages,
          union: union.size,
          totalMissing,
          defects,
          duplicates: listDuplicates ? hygiene : hygiene.length,
          coverage: coverage.map((c) => ({
            lang: c.lang,
            have: c.have,
            missing: c.missing.length,
            pct: Number(c.pct.toFixed(2)),
            keys: listMissing ? c.missing : undefined,
          })),
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`Catalogs: ${languages.map((l) => `${l} ${loaded.get(l).table.size}`).join(", ")}`);
    console.log(
      `Comparable union across ${coverage.map((c) => c.lang).join(", ")}: ${union.size} keys`,
    );
    for (const c of coverage) {
      console.log(
        `  ${c.lang}: ${c.have} present, ${c.missing.length} missing, ${c.pct.toFixed(1)} percent of union`,
      );
    }
    if (listMissing) {
      for (const c of coverage) {
        if (!c.missing.length) continue;
        console.log("");
        console.log(`${c.lang} missing ${c.missing.length}:`);
        for (const key of c.missing) console.log(`  ${JSON.stringify(key)}`);
      }
    }
    console.log("");
    if (defects.length) {
      console.log(`${defects.length} defects:`);
      for (const d of defects) console.log(`  ${d}`);
    } else {
      console.log("No defects.");
    }
    if (hygiene.length) {
      console.log("");
      console.log(
        `${hygiene.length} shadowed duplicate keys, reported but never fatal. Use --list-duplicates to see them.`,
      );
      if (listDuplicates) for (const h of hygiene) console.log(`  ${h}`);
    }
  }

  let failed = false;
  if (strict && defects.length) {
    console.error(`check-i18n: ${defects.length} defects and --strict was set.`);
    failed = true;
  }
  if (maxMissing !== null && totalMissing > maxMissing) {
    console.error(`check-i18n: ${totalMissing} missing keys exceeds --max-missing=${maxMissing}.`);
    failed = true;
  }
  process.exitCode = failed ? 1 : 0;
  return { defects, hygiene, coverage, union };
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) await run(process.argv.slice(2));

export { run, collect, LOCALES_DIR, DEFAULT_IO_CONCURRENCY };
