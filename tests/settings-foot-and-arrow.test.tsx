import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";

const { SettingsFooter } = evaluateModule("src/views/settings/settings-footer.tsx", {
  "@/lib/i18n": { useT: () => (text: string) => text },
  "./kit": { ROW_ACTION: "", ROW_ACTION_DANGER: "", ROW_ACTION_PRIMARY: "" },
});
const save = { id: "save", label: "Save changes", tone: "primary", onSelect() {} };

/** Draws the foot of a settings page and says how much room the page keeps free for it. */
async function pageWithFoot(
  position: string,
  run: (room: () => string, grow: (height: number) => Promise<void>) => Promise<void>,
) {
  await withDomPage(async ({ document, window, render, act }) => {
    let resized = () => {};
    const g = globalThis as Record<string, unknown>;
    const before = [g.ResizeObserver, g.getComputedStyle];
    g.getComputedStyle = window.getComputedStyle.bind(window);
    g.ResizeObserver = class {
      constructor(run: () => void) {
        resized = run;
      }
      observe() {}
      disconnect() {}
    };
    let height = 64;
    Object.defineProperty(window.HTMLElement.prototype, "offsetHeight", { get: () => height });
    document.head.innerHTML = `<style>.hset-footer { position: ${position} }</style>`;
    try {
      const page = (foot: boolean) => (
        <div className="harbor-settings-shell">
          {foot && <SettingsFooter reg={{ note: "Applies when you save.", actions: [save] }} />}
        </div>
      );
      await render(page(true));
      const shell = document.querySelector<HTMLElement>(".harbor-settings-shell")!;
      const room = () => shell.style.getPropertyValue("--harbor-page-foot");
      await run(room, (to) => act(() => ((height = to), resized())));
      await render(page(false));
      assert.equal(room(), "", "a page without a foot keeps nothing free");
    } finally {
      [g.ResizeObserver, g.getComputedStyle] = before;
    }
  });
}

test("the way back to the top stays above the foot, however many lines it takes", async () => {
  await pageWithFoot("sticky", async (room, grow) => {
    await grow(64);
    assert.equal(room(), "64px");
    await grow(115);
    assert.equal(room(), "115px", "long words in a language need a second line");
  });
});

test("a foot that goes away with the page needs no room", async () => {
  await pageWithFoot("static", async (room, grow) => {
    await grow(115);
    assert.equal(room(), "0px");
  });
});
