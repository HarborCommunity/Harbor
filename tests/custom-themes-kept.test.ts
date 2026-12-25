import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { CustomTheme } from "../src/lib/custom-themes.ts";

// Self-made themes live in IndexedDB, with localStorage as the place for when it is out of reach.
// Whatever goes wrong there, a theme somebody made must still be stored afterwards.

const KEY = "harbor.custom-themes.v1";
const idb = new Map<string, unknown>();
const local = new Map<string, string>();
/** How IndexedDB behaves right now. */
let trouble: "none" | "read" | "open" | "commit" = "none";
let localFull = false;
let puts = 0;
let onPut: (() => void) | null = null;

type Listener = (() => void) | null;
const request = <T>(run: () => T, fail: () => boolean) => {
  const req = {
    result: undefined as T | undefined,
    onsuccess: null as Listener,
    onerror: null as Listener,
  };
  queueMicrotask(() => {
    if (fail()) return req.onerror?.();
    req.result = run();
    req.onsuccess?.();
  });
  return req;
};
const db = {
  objectStoreNames: { contains: () => true },
  transaction() {
    const tx = {
      oncomplete: null as Listener,
      onerror: null as Listener,
      onabort: null as Listener,
      objectStore: () => ({
        get: (key: string) =>
          request(
            () => idb.get(key),
            () => trouble === "read",
          ),
        put(value: unknown, key: string) {
          puts++;
          onPut?.();
          const before = idb.get(key);
          const req = request(
            () => void idb.set(key, value),
            () => false,
          );
          // A full disk shows only when the transaction ends, after the request succeeded.
          setImmediate(() => {
            if (trouble !== "commit") return tx.oncomplete?.();
            if (before === undefined) idb.delete(key);
            else idb.set(key, before);
            tx.onabort?.();
          });
          return req;
        },
      }),
    };
    return tx;
  },
};
Object.assign(globalThis, {
  indexedDB: {
    open: () => {
      const req = request(
        () => db,
        () => trouble === "open",
      );
      return Object.assign(req, { onupgradeneeded: null, onblocked: null });
    },
  },
  localStorage: {
    get length() {
      return local.size;
    },
    key: (index: number) => [...local.keys()][index] ?? null,
    getItem: (key: string) => local.get(key) ?? null,
    removeItem: (key: string) => void local.delete(key),
    setItem(key: string, value: string) {
      if (localFull) throw new DOMException("full", "QuotaExceededError");
      local.set(key, value);
    },
  },
});

const TOKENS =
  "canvas surface elevated raised ink ink-muted ink-subtle edge edge-soft accent accent-soft danger";
const theme = (id: string, name = id) =>
  ({
    id: `user:${id}`,
    name,
    blurb: "",
    swatch: ["#000000", "#111111", "#222222"],
    tokens: Object.fromEntries(TOKENS.split(" ").map((token) => [`--color-${token}`, "#000000"])),
  }) as unknown as CustomTheme;

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};
let starts = 0;
/** Harbor started again: fresh modules, the same storage. */
async function start(
  meanwhile?: (themes: typeof import("../src/lib/custom-themes.ts")) => void,
): Promise<typeof import("../src/lib/custom-themes.ts")> {
  const { registerHooks } = await import("node:module");
  const run = ++starts;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      const found = next(specifier, context);
      return /custom-themes|theme-storage/.test(found.url)
        ? { ...found, url: `${found.url}?start=${run}` }
        : found;
    },
  });
  const themes = await import(`../src/lib/custom-themes.ts?start=${run}`);
  hook.deregister();
  meanwhile?.(themes);
  await themes.hydrateCustomThemes();
  await settle();
  return themes;
}
const names = (list: CustomTheme[]) => list.map((entry) => entry.name).sort();
const afterRestart = async () => names((await start()).getCustomThemes());

beforeEach(() => {
  idb.clear();
  local.clear();
  trouble = "none";
  localFull = false;
  puts = 0;
  onPut = null;
  idb.set("custom-themes", JSON.stringify([theme("mine"), theme("second")]));
});

for (const kind of ["read", "open"] as const) {
  test(`themes stay when the storage cannot be read at the start (${kind})`, async () => {
    trouble = kind;
    await start();
    trouble = "none";
    assert.deepEqual(await afterRestart(), ["mine", "second"]);
  });

  test(`a theme saved while the storage cannot be read joins the others (${kind})`, async () => {
    trouble = kind;
    const themes = await start();
    assert.equal(themes.saveCustomTheme(theme("new")), true);
    await settle();
    trouble = "none";
    assert.deepEqual(await afterRestart(), ["mine", "new", "second"]);
  });

  test(`with the other storage full as well, a save says that it failed (${kind})`, async () => {
    trouble = kind;
    localFull = true;
    const themes = await start();
    assert.equal(themes.saveCustomTheme(theme("new")), false);
    assert.deepEqual(names(themes.getCustomThemes()), []);
    await settle();
    trouble = "none";
    localFull = false;
    assert.deepEqual(await afterRestart(), ["mine", "second"]);
  });

  test(`a storage that answers again gives the themes back without a restart (${kind})`, async () => {
    trouble = kind;
    const themes = await start();
    assert.deepEqual(names(themes.getCustomThemes()), []);
    trouble = "none";
    let told = 0;
    themes.subscribeCustomThemes(() => told++);
    await settle();
    assert.deepEqual(names(themes.getCustomThemes()), ["mine", "second"]);
    assert.ok(told > 0, "the open page hears of it");
  });
}

test("a theme removed while the storage is out of reach does not come back", async () => {
  trouble = "read";
  const themes = await start();
  themes.saveCustomTheme(theme("mine"));
  themes.removeCustomTheme("user:mine");
  trouble = "none";
  themes.subscribeCustomThemes(() => {});
  await settle();
  assert.deepEqual(names(themes.getCustomThemes()), ["second"]);
  assert.deepEqual(await afterRestart(), ["second"]);
});

test("a write that fails at its end is kept in the other storage", async () => {
  const themes = await start();
  trouble = "commit";
  themes.saveCustomTheme(theme("new"));
  await settle();
  trouble = "none";
  assert.deepEqual(await afterRestart(), ["mine", "new", "second"]);
});

test("themes saved after a write that failed are not replaced by the copy it left", async () => {
  const themes = await start();
  trouble = "commit";
  themes.saveCustomTheme(theme("mine", "first try"));
  await settle();
  trouble = "none";
  themes.saveCustomTheme(theme("mine", "second try"));
  themes.removeCustomTheme("user:second");
  await settle();
  assert.deepEqual(await afterRestart(), ["second try"]);
});

test("restored themes are not replaced by the copy an earlier failed write left", async () => {
  const themes = await start();
  trouble = "commit";
  themes.saveCustomTheme(theme("mine", "first try"));
  await settle();
  trouble = "none";
  await themes.restoreCustomThemes(JSON.stringify([theme("mine", "restored")]));
  assert.deepEqual(await afterRestart(), ["first try (2)", "restored", "second"]);
});

test("a stored list that is no list is left as it is", async () => {
  idb.set("custom-themes", '[{"id":"user:mine"');
  const themes = await start();
  themes.saveCustomTheme(theme("new"));
  await settle();
  assert.equal(idb.get("custom-themes"), '[{"id":"user:mine"');
  assert.deepEqual(await afterRestart(), ["new"]);
});

test("old themes move over once, and a theme saved meanwhile is not left behind", async () => {
  idb.clear();
  local.set(KEY, JSON.stringify([theme("old")]));
  // The save falls into the moment in which the move is being written.
  const themes = await start((loaded) => {
    onPut = () => {
      onPut = null;
      setImmediate(() => loaded.saveCustomTheme(theme("meanwhile")));
    };
  });
  assert.deepEqual(names(themes.getCustomThemes()), ["meanwhile", "old"]);
  assert.deepEqual(await afterRestart(), ["meanwhile", "old"]);
});

test("themes whose move is refused stay where they were", async () => {
  local.set(KEY, JSON.stringify([theme("old")]));
  trouble = "commit";
  await start();
  trouble = "none";
  assert.deepEqual(await afterRestart(), ["mine", "old", "second"]);
});

test("a start with nothing to move writes nothing", async () => {
  await start();
  assert.equal(puts, 0);
});

for (const kind of ["read", "open"] as const) {
  test(`a backup neither forgets nor replaces themes it cannot reach (${kind})`, async () => {
    trouble = kind;
    const themes = await start();
    await assert.rejects(themes.backupCustomThemes());
    assert.equal(await themes.restoreCustomThemes(JSON.stringify([theme("mine", "old")])), false);
    trouble = "none";
    assert.deepEqual(await afterRestart(), ["mine", "second"]);
  });
}

test("restored themes that no storage takes are not in the list either", async () => {
  const themes = await start();
  trouble = "commit";
  localFull = true;
  assert.equal(await themes.restoreCustomThemes(JSON.stringify([theme("new")])), false);
  assert.deepEqual(names(themes.getCustomThemes()), ["mine", "second"]);
});
