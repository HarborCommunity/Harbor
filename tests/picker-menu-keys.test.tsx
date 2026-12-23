import assert from "node:assert/strict";
import test from "node:test";
import type { FacetRowEntry } from "@/views/play-picker/facet-menu-row";
import { act, FILM, renderElement } from "./helpers/picker-dom.tsx";

// The turning wheel draws on a canvas while it is loaded, and jsdom has none.
const { HTMLInputElement, HTMLSelectElement, HTMLTextAreaElement } = window;
Object.assign(globalThis, { HTMLInputElement, HTMLSelectElement, HTMLTextAreaElement });
window.HTMLCanvasElement.prototype.getContext = (() => ({ fillRect() {} })) as never;

const { useKeyboardNavigation } = await import("@/lib/keyboard-navigation");
const { CompanionProfilesProvider } = await import("@/lib/profiles");
const { AddonMenu } = await import("@/views/play-picker/addon-menu");
const { FacetMenuRow } = await import("@/views/play-picker/facet-menu-row");
const { AutoPlayTransition } = await import("@/views/play-picker/auto-play-transition");

// jsdom has no layout: everything gets a place of its own, in the order of the page.
const own = Element.prototype;
own.getBoundingClientRect = function (this: Element) {
  const top = [...document.querySelectorAll("*")].indexOf(this) * 40;
  return { left: 10, top, width: 90, height: 30, right: 100, bottom: top + 30 } as DOMRect;
};
own.getClientRects = function (this: Element) {
  return [this.getBoundingClientRect()] as unknown as DOMRectList;
};
own.scrollIntoView = () => {};
document.hasFocus = () => true;
document.head.innerHTML = "<style>.hidden, .invisible { display: none }</style>";

let left = 0;

function Page({ children }: { children: React.ReactNode }) {
  useKeyboardNavigation({
    wrap: false,
    onBack: () => {
      left++;
      return true;
    },
  });
  return children;
}

const settle = () => act(async () => new Promise((done) => setTimeout(done, 40)));
const named = () => {
  const at = document.activeElement!;
  return at === document.body ? "" : (at.getAttribute("aria-label") ?? at.textContent);
};
async function press(key: string) {
  const at = document.activeElement ?? document.body;
  const event = new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true });
  await act(async () => {
    at.dispatchEvent(event);
    if (key === "Enter" && !event.defaultPrevented) (at as HTMLElement).click();
  });
  await settle();
}

async function show(page: React.ReactNode) {
  left = 0;
  return renderElement(<Page>{page}</Page>);
}

const none = () => {};
const quality = {
  dim: { key: "resolution", label: "Resolution" } as FacetRowEntry["dim"],
  options: ["2160p", "1080p"].map((key) => ({ key, label: key, count: 1 })),
  total: 2,
  value: "all",
};
const list = (
  <>
    <AddonMenu
      value="all"
      onPick={none}
      options={[{ id: "one", name: "One", count: 2 }]}
      logos={new Map()}
      total={2}
    />
    <FacetMenuRow
      facets={[quality]}
      onFacet={none}
      filters={[]}
      activeFilterId={null}
      onSelectFilter={none}
      onNewFilter={none}
      onEditFilter={none}
      sourceSort="default"
      onSourceSort={none}
    />
  </>
);

for (const [name, what, first] of [
  ["All", "the add-on menu", "All sources"],
  ["Sort sources: Default order", "the order menu", "Default order"],
  ["Resolution filter: All", "a filter menu", "All"],
]) {
  test(`${what} takes the keys, and Escape closes it before it leaves the list`, async () => {
    const view = await show(list);
    try {
      const button = [...document.querySelectorAll<HTMLElement>("button")].find(
        (b) => (b.getAttribute("aria-label") ?? b.textContent) === name,
      );
      assert.ok(button, "the button is there");
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
      button.focus();
      await press("Enter");
      assert.equal(button.getAttribute("aria-expanded"), "true");
      assert.ok(named()?.startsWith(first), `the keys are on "${named()}"`);
      assert.ok(document.activeElement !== button);
      await press("ArrowDown");
      assert.ok(document.activeElement!.closest("[data-tv-focus-scope]"));
      await press("Escape");
      assert.equal(button.getAttribute("aria-expanded"), "false");
      assert.ok(document.activeElement === button, `the keys are on "${named()}"`);
      assert.equal(left, 0);
      await press("Escape");
      assert.equal(left, 1);
    } finally {
      await view.unmount();
    }
  });
}

test("Escape closes a menu that the mouse has opened, too", async () => {
  const view = await show(list);
  try {
    window.dispatchEvent(new Event("pointerdown"));
    const button = document.querySelector<HTMLElement>('[aria-label^="Sort sources"]')!;
    await act(async () => button.click());
    assert.ok(
      !document.activeElement!.closest("[data-tv-focus-scope]"),
      "the mouse needs no focus",
    );
    await press("Escape");
    assert.equal(button.getAttribute("aria-expanded"), "false");
    assert.equal(left, 0);
  } finally {
    await view.unmount();
  }
});

test("while Harbor connects, Escape cancels and another Enter does nothing", async () => {
  let cancelled = 0;
  const view = await show(
    <CompanionProfilesProvider>
      <AutoPlayTransition meta={FILM} resolving onCancel={() => cancelled++} />
    </CompanionProfilesProvider>,
  );
  try {
    await press("Enter");
    assert.equal(cancelled, 0);
    await press("Escape");
    assert.equal(cancelled, 1);
    assert.equal(left, 0);
  } finally {
    await view.unmount();
  }
});
