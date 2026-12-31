import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import * as theme from "../src/lib/theme.ts";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

test("the tiles of the looks speak the language of Harbor", async () => {
  const { ColorThemeBody } = evaluateModule(
    "src/views/settings/theme-panel/color-theme-body.tsx",
    quietImports({
      "@/lib/theme": theme,
      "@/lib/i18n": { useT: () => (key: string) => `<${key}>` },
      "./custom-editor": { CustomEditor: () => null },
      "./theme-editor-store": {
        consumeThemeEditorRequest: () => false,
        subscribeThemeEditorRequest: () => () => {},
      },
    }),
  );
  const nothing = () => {};
  await withDomPage(async ({ document, render }) => {
    await render(
      <ColorThemeBody
        activePreset="nord"
        fontPair="sentient-switzer"
        customColors={null}
        restoreTheme={theme.DEFAULT_THEME}
        onSelect={nothing}
        onSaveCustom={nothing}
        onClearCustom={nothing}
      />,
    );
    const words = document.body.textContent!;
    for (const id of ["cool-grey", "harbor", "nord"] as const)
      assert.ok(words.includes(`<${theme.THEME_PRESETS[id].blurb}>`), id);
  });
});
