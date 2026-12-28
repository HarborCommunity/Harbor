// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { createElement } from "react";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const known = { "@/lib/addon-id-prefixes": await import("../src/lib/addon-id-prefixes.ts") };

const listed = (idPrefixes: unknown) => ({
  manifest: { id: "a", name: "A", resources: ["stream"], types: ["series"], idPrefixes },
  transportUrl: "https://a.example/manifest.json",
  source: "harbor-local",
  installed: true,
});

test("a space around a declared prefix does not keep the addon from being asked", () => {
  const { fitsIdPrefixes, idPrefixList } = known["@/lib/addon-id-prefixes"];
  for (const declared of [" mx: ", ["tt", "mx: "], ["\tmx:"]]) {
    assert.equal(fitsIdPrefixes(declared, "mx:507:show"), true, JSON.stringify(declared));
    assert.equal(fitsIdPrefixes(declared, "kitsu:1"), false, JSON.stringify(declared));
  }
  assert.deepEqual(idPrefixList([" mx: ", " ", 7]), ["mx:"]);
});

test("the addon page sorts an addon whose id prefix is text like one with a list", () => {
  const { categorizeAddon, matchesRail } = evaluateModule(
    "src/lib/addons-store/store.ts",
    quietImports({ ...known, "./curated": { CURATED_ADDONS: [] } }),
  );
  for (const anime of ["kitsu:", ["kitsu:"]]) {
    assert.equal(categorizeAddon(listed(anime)), "anime");
    assert.equal(matchesRail(listed(anime), "anime"), true);
  }
  for (const other of ["tt", ["tt"], undefined, null, 7]) {
    assert.equal(categorizeAddon(listed(other)), "streams");
    assert.equal(matchesRail(listed(other), "anime"), false);
  }
});

test("an addon's own page shows an id prefix that is written as text", async () => {
  const { AddonDetail } = evaluateModule(
    "src/views/addons/addon-detail.tsx",
    quietImports({
      ...known,
      "@/lib/addons-store/addon-background": { useAddonBackground: () => ({}) },
      "@/lib/discord/activity-hint": { pushActivityHint: () => () => {} },
      "@/lib/i18n": { useT: () => (key: string) => key },
      "@/lib/settings": { useSettings: () => ({ settings: { hideContent: {} } }) },
      "./addons-utils": { idOf: () => "a", nameOf: () => "a", resourceLabels: () => [] },
    }),
  );
  for (const prefixes of ["mx:", ["mx:"], ["", "mx:"], "", [" "]]) {
    await withDomPage(async (page) => {
      page.window.HTMLElement.prototype.scrollTo = () => {};
      const resolved = listed(prefixes);
      const props = { resolved, related: [], recommended: [], installedIds: new Set() };
      await page.render(createElement(AddonDetail, props));
      const text = page.document.body.textContent ?? "";
      if (String(prefixes).includes("mx:")) assert.match(text, /ID prefixes\s*mx:/);
      else assert.doesNotMatch(text, /ID prefixes/);
    });
  }
});
