import assert from "node:assert/strict";
import test from "node:test";
import {
  applyHomeRowCustomization,
  effectiveOrder,
  leadWithUnplacedRows,
  moveStreamingRow,
  resetHomeRows,
  STREAMING_ROW,
  streamingRowMoves,
  type HomeRowCustomization,
  type StreamingSpot,
} from "../src/lib/home-customization.ts";
import type { HomeRow } from "../src/views/home/home-types.ts";

const row = (key: string): HomeRow => ({
  key,
  type: "movie",
  name: key,
  metas: [],
  page: 1,
  hasMore: false,
});

/** Home as the person sees it: the row joins the list once the saved order names it. */
function home(spot: StreamingSpot, saved = resetHomeRows(), lead: HomeRow[] = []) {
  const rows = () => {
    const placed = saved.order.includes(STREAMING_ROW);
    const all = [...(placed ? [row(STREAMING_ROW)] : []), ...lead, row("a"), row("b"), row("c")];
    return applyHomeRowCustomization(all, leadWithUnplacedRows(saved, lead), true);
  };
  const keys = () => effectiveOrder(rows(), leadWithUnplacedRows(saved, lead));
  return {
    move(delta: -1 | 1) {
      saved = moveStreamingRow(saved, lead, rows(), delta, spot);
      return this.shown();
    },
    shown() {
      const order = keys().map((key) => (key === STREAMING_ROW ? "*" : key));
      if (!order.includes("*")) order[spot === "above" ? "unshift" : "push"]("(*)");
      return order.join(" ");
    },
    moves: () => streamingRowMoves(keys(), spot),
    saved: (): HomeRowCustomization => saved,
  };
}

test("Your Streaming moves down through the rows and back to its own spot", () => {
  const page = home("above");
  assert.equal(page.shown(), "(*) a b c");
  assert.deepEqual(page.moves(), { up: false, down: true });
  assert.equal(page.move(-1), "(*) a b c");
  assert.equal(page.move(1), "* a b c");
  assert.equal(page.move(1), "a * b c");
  assert.equal(page.move(1), "a b * c");
  assert.equal(page.move(1), "a b c *");
  assert.deepEqual(page.moves(), { up: true, down: false });
  assert.equal(page.move(1), "a b c *");
  for (const next of ["a b * c", "a * b c", "* a b c", "(*) a b c"])
    assert.equal(page.move(-1), next);
});

test("on phones, where it follows the rows, every press moves it too", () => {
  const page = home("below");
  assert.equal(page.shown(), "a b c (*)");
  assert.deepEqual(page.moves(), { up: true, down: false });
  assert.equal(page.move(1), "a b c (*)");
  for (const next of ["a b * c", "a * b c", "* a b c"]) assert.equal(page.move(-1), next);
  assert.deepEqual(page.moves(), { up: false, down: true });
  assert.equal(page.move(-1), "* a b c");
  for (const next of ["a * b c", "a b * c", "a b c (*)"]) assert.equal(page.move(1), next);
});

test("moving it keeps the saved order and leaves a seasonal row out of it", () => {
  const page = home("above", { ...resetHomeRows(), order: ["c", "a", "b"] }, [row("xmas")]);
  assert.equal(page.shown(), "(*) xmas c a b");
  page.move(1);
  assert.deepEqual(page.saved().order, [STREAMING_ROW, "c", "a", "b"]);
});

test("without other rows there is nowhere to move it", () => {
  for (const spot of ["above", "below"] as const)
    assert.deepEqual(streamingRowMoves([], spot), { up: false, down: false });
});
