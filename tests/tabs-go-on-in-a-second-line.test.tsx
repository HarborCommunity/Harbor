import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const inside = (file: string, name: string, known: Record<string, unknown> = {}) =>
  evaluateModule(
    file,
    quietImports({ "@/lib/i18n": { useT: () => (text: string) => text }, ...known }),
    `${readFileSync(file, "utf8")}\nexport { ${name} as Part };`,
  ).Part;
const wraps = (line: Element) =>
  line.classList.contains("flex-wrap") && !line.matches("[class*='overflow-x']");

const FOLDER = "src/views/folder-hub.tsx";
test("the tabs of a folder go on in a second line", () =>
  withDomPage(async ({ document, render }) => {
    const Tabs = inside(FOLDER, "FolderHubTabs");
    const options = [
      { id: "a", title: "One" },
      { id: "b", title: "Two" },
    ];
    await render(<Tabs active="a" options={options} onChange={() => {}} />);
    assert.ok(wraps(document.querySelector("button")!.parentElement!));
  }));

test("the lists of Top Manga go on in a second line, and the mark goes with the chosen one", () =>
  withDomPage(async ({ act, document, render, window }) => {
    let measureAgain = () => {};
    Object.assign(globalThis, {
      ResizeObserver: class {
        constructor(run: () => void) {
          measureAgain = run;
        }
        observe() {}
        disconnect() {
          measureAgain = () => {};
        }
      },
    });
    const place: Record<string, { left: number; top: number }> = {
      One: { left: 100, top: 50 },
      Two: { left: 100, top: 104 },
    };
    window.HTMLElement.prototype.getBoundingClientRect = function () {
      const { left, top } = place[this.textContent ?? ""] ?? { left: 100, top: 50 };
      return { left, top, bottom: top + 44, width: 80 } as DOMRect;
    };
    const Switch = inside("src/views/manga/top-manga-modal.tsx", "CollectionSwitch", {
      "@/lib/manga/collections": {
        MANGA_COLLECTIONS: [
          { id: "a", name: "One" },
          { id: "b", name: "Two" },
        ],
      },
    });
    const mark = () => document.querySelector<HTMLElement>("span[aria-hidden]")!.style;

    await render(<Switch active="a" onSelect={() => {}} />);
    assert.ok(wraps(document.querySelector("button")!.parentElement!));
    const first = parseFloat(mark().top);
    assert.ok(first >= 44, "it stands under the first line");

    await render(<Switch active="b" onSelect={() => {}} />);
    assert.equal(parseFloat(mark().top), first + 54, "and under the second one");
    assert.equal(mark().left, "0px");

    // A wider window has room for both in one line.
    place.Two = { left: 200, top: 50 };
    await act(() => measureAgain());
    assert.equal(parseFloat(mark().top), first);
    assert.equal(mark().left, "100px");
  }));
