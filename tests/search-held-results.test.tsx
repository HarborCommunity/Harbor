import assert from "node:assert/strict";
import test from "node:test";
import { useHeldResults } from "../src/components/search/use-held-results.ts";
import type { SearchResults } from "../src/lib/search.ts";
import { withDomPage } from "./helpers/module-dom.ts";

const found = (query: string, topMatchPending: boolean) =>
  ({ query, topMatchPending }) as SearchResults;

let shown: SearchResults | null = null;
function Shown(props: { results: SearchResults | null; taken?: boolean }) {
  shown = useHeldResults(props.results, props.taken ?? false);
  return null;
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("the lists wait until it is known who gets the large place", async () => {
  await withDomPage(async (page) => {
    await page.render(<Shown results={null} />);
    assert.equal(shown, null);
    await page.render(<Shown results={found("dune", true)} />);
    assert.equal(shown, null);
    const known = found("dune", false);
    await page.render(<Shown results={known} />);
    assert.equal(shown, known);
  });
});

test("somebody who has the large place already lets them in", async () => {
  await withDomPage(async (page) => {
    const results = found("tom hanks", true);
    await page.render(<Shown results={results} taken />);
    assert.equal(shown, results);
  });
});

test("a slow source holds them up for a moment only, and so for every new word", async () => {
  await withDomPage(async (page) => {
    const slow = found("dune", true);
    await page.render(<Shown results={slow} />);
    await page.act(() => wait(400));
    // More results that come in meanwhile do not start the wait over.
    const more = found("dune", true);
    await page.render(<Shown results={more} />);
    assert.equal(shown, null);
    await page.act(() => wait(400));
    assert.equal(shown, more);

    await page.render(<Shown results={found("dune part", true)} />);
    assert.equal(shown, null);
  });
});
