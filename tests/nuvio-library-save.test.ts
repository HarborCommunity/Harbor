import assert from "node:assert/strict";
import test from "node:test";
import { inNuvio } from "./helpers/addon-accounts";

const {
  addNuvioLibraryItem,
  flushNuvioLibraryMutations,
  pullNuvioLibraryDelta,
  pullNuvioLibrarySnapshot,
  readCachedNuvioLibrary,
} = await import("../src/lib/nuvio/nuvio-library.ts");

/** The Nuvio account with the titles `ids` in its library, and what its server does with each request. */
function nuvioLibrary(...ids: string[]) {
  inNuvio([], []);
  const library = { ids: new Set(ids), /** How many requests it does not answer. */ busy: 0 };
  const others = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const { pathname } = new URL(String(input), "http://localhost");
    if (init?.method !== "POST" || !pathname.includes("library")) return others(input, init);
    if (library.busy-- > 0) return new Response("", { status: 503 });
    const body = JSON.parse(String(init.body));
    // This one deletes every title that it is not given; the other two only add.
    if (pathname.endsWith("/rpc/sync_push_library")) library.ids.clear();
    for (const { content_id } of body.p_items ?? body) library.ids.add(content_id);
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  return library;
}

const save = (content_id: string) =>
  addNuvioLibraryItem(1, { content_id, content_type: "movie", name: content_id } as never);

test("a title that is saved while Nuvio is busy leaves the rest of the library alone", async () => {
  const library = nuvioLibrary("tt1", "tt2");
  library.busy = 1;
  save("tt3");
  assert.equal(await flushNuvioLibraryMutations(1), true);
  assert.deepEqual([...library.ids], ["tt1", "tt2", "tt3"]);
});

test("a title that Nuvio did not take is sent again", async () => {
  const library = nuvioLibrary("tt1", "tt2");
  library.busy = 9;
  save("tt3");
  assert.equal(await flushNuvioLibraryMutations(1), false);
  assert.deepEqual([...library.ids], ["tt1", "tt2"]);
  library.busy = 0;
  assert.equal(await flushNuvioLibraryMutations(1), true);
  assert.deepEqual([...library.ids], ["tt1", "tt2", "tt3"]);
});

type Page = (rows: object[], from: number) => object[] | null;
/** An account that is read a hundred titles at a time. What it has and how it answers can change. */
function inPages(ids: string[], page: Page) {
  inNuvio([], []);
  const account = { ids, page, asked: [] as number[] };
  const others = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const { pathname } = new URL(String(input), "http://localhost");
    if (pathname.endsWith("/library_items")) return new Response("", { status: 503 });
    if (!pathname.endsWith("/rpc/sync_pull_library")) return others(input, init);
    const { p_offset: from } = JSON.parse(String(init!.body));
    const isEnough = account.asked.push(from) > 20;
    const rows = account.ids.map((id) => ({ content_id: id, content_type: "movie", name: id }));
    const said = isEnough ? null : account.page(rows, from);
    return said ? Response.json(said) : new Response("", { status: 503 });
  }) as typeof fetch;
  return account;
}
const right: Page = (rows, from) => rows.slice(from, from + 100);
const titles = Array.from({ length: 250 }, (_, i) => `tt${i}`);
const onThisPc = () => readCachedNuvioLibrary(1).map(({ content_id }) => content_id);

test("the second hundred of a library that did not come takes no title from this PC", async () => {
  const account = inPages(titles, right);
  await pullNuvioLibrarySnapshot(1);
  assert.equal(onThisPc().length, 250);
  account.ids = ["tt900", ...titles];
  account.page = (rows, from) => (from ? null : right(rows, from));
  const shown = await pullNuvioLibrarySnapshot(1);
  assert.deepEqual([shown.length, shown[0].content_id, onThisPc().length], [251, "tt900", 251]);
  // What somebody has taken out elsewhere goes as soon as the whole list comes.
  account.ids = titles.slice(1);
  account.page = right;
  await pullNuvioLibrarySnapshot(1);
  assert.deepEqual(onThisPc(), titles.slice(1));
});

test("a Nuvio that sends the same hundred again and again is not asked for ever", async () => {
  const account = inPages(titles, (rows) => right(rows, 0));
  await pullNuvioLibrarySnapshot(1);
  assert.deepEqual(account.asked, [0, 100]);
});

/** Only the table answers, and no longer the pages. */
function byTable(account: ReturnType<typeof inPages>, table: string[]) {
  account.page = () => null;
  const others = globalThis.fetch;
  const rows = table.map((id) => ({ content_id: id, content_type: "movie", name: id }));
  globalThis.fetch = (async (input: string, init?: RequestInit) =>
    String(input).includes("/library_items")
      ? Response.json(rows)
      : others(input, init)) as typeof fetch;
}

test("a table that shows no title does not empty the library on this PC", async () => {
  const account = inPages(["tt1", "tt2"], right);
  await pullNuvioLibrarySnapshot(1);
  byTable(account, []);
  await pullNuvioLibrarySnapshot(1);
  assert.deepEqual(onThisPc(), ["tt1", "tt2"]);
});

test("a table is the whole library only when it is not cut at 500 titles", async () => {
  const many = Array.from({ length: 501 }, (_, i) => `tt${i}`);
  const account = inPages(many, right);
  await pullNuvioLibrarySnapshot(1);
  byTable(account, many.slice(0, 500));
  await pullNuvioLibrarySnapshot(1);
  assert.equal(onThisPc().length, 501);
  byTable(account, many.slice(0, 499));
  await pullNuvioLibrarySnapshot(1);
  assert.equal(onThisPc().length, 499);
});

test("a table that is cut at 500 titles takes away none of the 700 that had come", async () => {
  const many = Array.from({ length: 800 }, (_, i) => `tt${i}`);
  const account = inPages(many, right);
  byTable(account, many.slice(0, 500));
  account.page = (rows, from) => (from < 700 ? right(rows, from) : null);
  await pullNuvioLibrarySnapshot(1);
  assert.deepEqual(onThisPc(), many.slice(0, 700));
});

test("after half a library Harbor asks for all of it again, and not only for what is new", async () => {
  const account = inPages(titles, (rows, from) => (from ? null : right(rows, from)));
  const others = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) =>
    String(input).includes("/sync_get_library_delta_cursor")
      ? Response.json(7)
      : others(input, init)) as typeof fetch;
  await pullNuvioLibraryDelta(1);
  account.page = right;
  await pullNuvioLibraryDelta(1);
  assert.equal(onThisPc().length, 250);
});

test("a library that somebody has emptied elsewhere is empty here too", async () => {
  const account = inPages(["tt1", "tt2"], right);
  await pullNuvioLibrarySnapshot(1);
  account.ids = [];
  await pullNuvioLibrarySnapshot(1);
  assert.deepEqual(onThisPc(), []);
});
