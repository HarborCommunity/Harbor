import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { hiccups, inNuvio, signedIn, url } from "./helpers/addon-accounts";
import { evaluateModule, quietImports } from "./helpers/module-dom";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const store = await import("../src/lib/addon-store.ts");

const { loadNuvioState, saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");

const { ManualAddonCard, RecommendedAddonCard } = evaluateModule(
  "src/views/settings/streaming-panel.tsx",
  quietImports({
    "@/lib/addon-store": store,
    "@/lib/i18n": { useT: () => (text: string) => text },
    "./kit": {
      SettingRow: ({ warn, children }: { warn?: string; children: ReactNode }) =>
        createElement(
          "section",
          null,
          warn && createElement("p", { role: "alert" }, warn),
          children,
        ),
    },
  }),
);

/** Settings with the row of an add-on whose maker configures it at `easynews.example`. */
async function openSettings(
  row = createElement(ManualAddonCard, {
    title: "Easynews+",
    blurb: "",
    configureUrl: "https://easynews.example/configure",
  }),
) {
  const root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(row));
  const buttons = () => [...document.querySelectorAll("button")].map((b) => b.textContent);
  return {
    buttons,
    press: (name: string) =>
      act(async () => [...document.querySelectorAll("button")][buttons().indexOf(name)].click()),
    alert: () => document.querySelector("[role=alert]")?.textContent,
    close: () => act(async () => root.unmount()),
  };
}

test("the row of an add-on knows it again and takes it out of the account", async () => {
  const account = signedIn("a");
  await store.installFromUrl("https://easynews.example/my-login/manifest.json");
  await store.installFromUrl(url("another"));
  const settings = await openSettings();
  assert.ok(settings.buttons().includes("Remove"));
  account.hiccup = hiccups["an answer 503"];
  await settings.press("Remove");
  assert.equal(settings.alert(), "Couldn't remove. Try again.");
  assert.equal(account.list.length, 3);
  await settings.press("Remove");
  assert.ok(!settings.buttons().includes("Remove"));
  assert.equal(settings.alert(), undefined);
  assert.deepEqual(account.ids(), ["a", "another"]);
  await settings.close();
});

test("a row says that Nuvio wants a new sign-in before its add-on can be removed", async () => {
  const easynews = "https://easynews.example/my-login/manifest.json";
  inNuvio(["easynews"], ["easynews"]);
  await store.installFromUrl(easynews);
  await store.installFromUrl(url("comet"));
  saveNuvioState({ ...loadNuvioState(), session: null });
  const comet = { id: "comet", title: "Comet", blurb: "", urlBuilder: () => "", settings: {} };
  for (const row of [undefined, createElement(RecommendedAddonCard, comet)]) {
    const settings = await openSettings(row);
    await settings.press("Remove");
    assert.match(settings.alert() ?? "", /^Your Nuvio sign-in has expired\./);
    assert.ok(settings.buttons().includes("Remove"));
    await settings.close();
  }
});
