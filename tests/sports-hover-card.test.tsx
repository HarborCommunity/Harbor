import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const game = {
  id: "1",
  league: "NFL",
  state: "in",
  detail: "Q2",
  home: { name: "Home", score: "7" },
  away: { name: "Away", score: "3" },
};

async function card(
  shown: object,
  answer: () => Promise<unknown>,
  look: (body: HTMLElement) => void,
) {
  const { SportsHoverPreview } = evaluateModule(
    "src/views/live/live-home/sports/sports-hover-preview.tsx",
    quietImports({
      "react-dom": { createPortal: (children: unknown) => children },
      "@/components/spinner": { Spinner: () => <i data-wheel /> },
      "@/lib/beside-anchor": { besideAnchor: () => ({ maxHeight: 100, top: 0 }) },
      "@/lib/i18n": { useT: () => (text: string) => text },
      "@/lib/sports/espn": { fetchMatchSummary: answer },
    }),
  );
  await withDomPage(async ({ document, window, render, act }) => {
    await render(
      <SportsHoverPreview game={shown}>
        <b />
      </SportsHoverPreview>,
    );
    await act(() => {
      document
        .querySelector("b")!
        .dispatchEvent(new window.MouseEvent("mouseover", { bubbles: true }));
    });
    await act(() => new Promise((done) => setTimeout(done, 450)));
    look(document.body);
  });
}

test("the card over a game stops waiting when the score server does not answer", async () => {
  let asked = 0;
  await card(
    game,
    () => {
      asked += 1;
      return Promise.reject(new Error("no line"));
    },
    (body) => {
      assert.equal(asked, 1);
      assert.equal(body.querySelector("[data-wheel]") === null, true, "no wheel is left");
      assert.match(body.textContent!, /7 - 3/);
    },
  );
});

test("a game that has not begun has no score on its card", async () => {
  await card(
    {
      ...game,
      state: "pre",
      detail: "",
      home: { name: "Home", score: "0" },
      away: { name: "Away" },
    },
    async () => null,
    (body) => assert.doesNotMatch(body.textContent!, /\d/),
  );
});
