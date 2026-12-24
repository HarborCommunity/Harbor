import assert from "node:assert/strict";
import test from "node:test";
import { useState as useValue } from "react";
import { consumeBack, hasBackHandlers } from "../src/lib/back-intercept.ts";
import * as keyboard from "../src/lib/keyboard-navigation.ts";
import * as listDismiss from "../src/lib/use-list-dismiss.ts";
import { evaluateModule, quietImports, withDomPage, type DomPage } from "./helpers/module-dom.ts";

const imports = (known: Record<string, unknown> = {}) =>
  quietImports({
    "lucide-react": new Proxy({}, { get: () => () => null }),
    "@/lib/i18n": { useT: () => (key: string) => key },
    "@/lib/keyboard-navigation": keyboard,
    "@/lib/use-list-dismiss": listDismiss,
    ...known,
  });

const catalogs = [
  { key: "a", type: "movie", name: "Quiet", addonName: "Shelf", genres: [] },
  { key: "b", type: "series", name: "Loud", addonName: "Shelf", genres: [] },
];

/** Every list draws one button closed and its choices as further buttons when open. */
const LISTS: Record<string, () => React.ReactElement> = {
  "the genre on a genre's page": () => {
    const { Header } = evaluateModule(
      "src/views/filter/header.tsx",
      imports({
        "@/lib/feed/tags": { MOVIE_GENRES: { Action: 28, Drama: 18 } },
        "@/lib/view": { useView: () => ({ openFilter: () => {} }) },
        "./brand-hero": { BrandHero: () => null, useBrandArt: () => null },
        "./browsed": { isBrowsed: () => false, browsedId: () => 0 },
      }),
    );
    return <Header filter={{ kind: "genre", mediaType: "movie", name: "Drama", id: 18 }} />;
  },
  "the kind on Catalogs": () => {
    const { CatalogBrowser } = evaluateModule(
      "src/views/catalogs/catalog-browser.tsx",
      imports({
        "@/lib/session-state": { useSessionState: (_: string, first: unknown) => useValue(first) },
        "@/lib/view": { useView: () => ({ openGrid: () => {} }) },
        "@/lib/catalog-browse": { catalogTypeLabelKey: (type: string) => type },
      }),
    );
    return <CatalogBrowser catalogs={catalogs} />;
  },
  "the addon on Catalogs": () => {
    const { AddonFilterSelect } = evaluateModule(
      "src/views/catalogs/addon-filter-select.tsx",
      imports(),
    );
    return (
      <AddonFilterSelect
        addons={[
          { name: "Shelf", count: 2 },
          { name: "Other", count: 1 },
        ]}
        value="all"
        onChange={() => {}}
      />
    );
  },
};

const buttons = (page: DomPage) => [...page.document.querySelectorAll("button")];

async function opened(page: DomPage, name: string) {
  await page.render(LISTS[name]());
  const closed = buttons(page).length;
  const trigger = buttons(page)[0];
  await page.act(() => trigger.click());
  assert.ok(buttons(page).length > closed, "the list opened");
  return { closed, trigger };
}

for (const name of Object.keys(LISTS)) {
  test(`Back closes the open list and stays on the page: ${name}`, async () => {
    await withDomPage(async (page) => {
      const { closed, trigger } = await opened(page, name);
      const choice = buttons(page).find((b) => b !== trigger && trigger.nextSibling?.contains(b))!;
      choice.focus();
      let taken = false;
      await page.act(() => {
        taken = consumeBack();
      });
      assert.equal(taken, true, "the list took the Back");
      assert.equal(buttons(page).length, closed, "the list is closed");
      assert.equal(page.document.activeElement === trigger, true, "its button has the focus again");
      assert.equal(hasBackHandlers(), false, "the next Back means the page");
    });
  });

  test(`a click beside the open list closes it: ${name}`, async () => {
    await withDomPage(async (page) => {
      const { closed, trigger } = await opened(page, name);
      const press = (on: Element) =>
        page.act(() => {
          on.dispatchEvent(new page.window.MouseEvent("mousedown", { bubbles: true }));
        });
      await press(trigger);
      assert.ok(buttons(page).length > closed, "a press on the list itself leaves it open");
      await press(page.document.body);
      assert.equal(buttons(page).length, closed);
      assert.equal(hasBackHandlers(), false);
    });
  });
}

test("a list left open on a page that is out of sight does not eat the Back", async () => {
  await withDomPage(async (page) => {
    const { closed, trigger } = await opened(page, "the addon on Catalogs");
    trigger.parentElement!.checkVisibility = () => false;
    let taken = true;
    await page.act(() => {
      taken = consumeBack();
    });
    assert.equal(taken, false);
    assert.equal(buttons(page).length, closed);
  });
});
