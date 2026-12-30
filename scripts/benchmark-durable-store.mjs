import assert from "node:assert/strict";
import { loadSource } from "../tests/helpers/load-source.ts";

async function measure(name, prepare, run) {
  const samples = [];
  for (let i = 0; i < 9; i++) {
    const input = prepare();
    const start = performance.now();
    await run(input);
    if (i >= 2) samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  console.log(
    name,
    "median ms",
    samples[3].toFixed(3),
    "range",
    samples[0].toFixed(3),
    samples[6].toFixed(3),
  );
}

globalThis.__TAURI_INTERNALS__ = {};
globalThis.window = { addEventListener() {} };
for (const count of [100, 5000]) {
  const data = new Map();
  const file = {};
  for (let i = 0; i < count; i++) {
    const prefix = i % 20 === 0 ? "harbor.watchlist.v1." : "harbor.cache.";
    const key = prefix + i;
    data.set(key, "[]");
    if (i % 20 === 0) file[key] = "[]";
  }
  data.set("harbor.durable-store.v1", "1");
  const keys = [...data.keys()];
  globalThis.localStorage = {
    length: keys.length,
    key: (i) => keys[i],
    getItem: (key) => data.get(key) ?? null,
    removeItem: (key) => data.delete(key),
  };
  const payload = JSON.stringify(file);
  const makeStore = () =>
    loadSource("src/lib/durable-store.ts", {
      "@tauri-apps/api/core": {
        invoke: async (cmd, args) => {
          if (cmd === "user_data_read") return payload;
          assert.equal(cmd, "user_data_write");
          assert.equal(args.content, payload);
        },
      },
    });
  await measure("Boot reconciliation " + count, makeStore, (store) => store.loadDurableStore());
  const store = makeStore();
  await store.loadDurableStore();
  await measure(
    "Unchanged flush " + count,
    () => store,
    (s) => s.flushDurableStore(),
  );
  assert.deepEqual(store.durableSnapshot(), file);
}
