import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import type { SearchResults } from "../src/lib/search.ts";

const dom = new JSDOM('<div id="app"></div>');
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  IS_REACT_ACT_ENVIRONMENT: true,
});
const { createRoot } = await import("react-dom/client");
const { useHeldResults } = await import("../src/components/search/use-held-results.ts");

const found = (query: string, topMatchPending: boolean) =>
  ({ query, topMatchPending }) as SearchResults;

async function mount(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  dom.window.setTimeout = setTimeout as unknown as typeof dom.window.setTimeout;
  dom.window.clearTimeout = clearTimeout as unknown as typeof dom.window.clearTimeout;
  const root = createRoot(dom.window.document.querySelector("#app")!);
  t.after(() => act(async () => root.unmount()));
  let shown: SearchResults | null = null;
  function Shown(props: { results: SearchResults | null; taken: boolean }) {
    shown = useHeldResults(props.results, props.taken);
    return null;
  }
  return {
    shown: () => shown,
    show: (results: SearchResults | null, taken = false) =>
      act(async () => root.render(<Shown results={results} taken={taken} />)),
    wait: (ms: number) => act(async () => t.mock.timers.tick(ms)),
  };
}

test("the lists wait until it is known who gets the large place", async (t) => {
  const page = await mount(t);
  await page.show(null);
  assert.equal(page.shown(), null);
  await page.show(found("dune", true));
  assert.equal(page.shown(), null);
  const known = found("dune", false);
  await page.show(known);
  assert.equal(page.shown(), known);
});

test("somebody who has the large place already lets them in", async (t) => {
  const page = await mount(t);
  const results = found("tom hanks", true);
  await page.show(results, true);
  assert.equal(page.shown(), results);
});

test("a slow source holds them up for a moment only, and so for every new word", async (t) => {
  const page = await mount(t);
  await page.show(found("dune", true));
  await page.wait(400);
  // More results that come in meanwhile do not start the wait over.
  const more = found("dune", true);
  await page.show(more);
  await page.wait(299);
  assert.equal(page.shown(), null);
  await page.wait(1);
  assert.equal(page.shown(), more);

  await page.show(found("dune part", true));
  assert.equal(page.shown(), null);
});
