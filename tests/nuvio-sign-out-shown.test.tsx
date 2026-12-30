import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import * as icons from "lucide-react";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const SIGN_OUT = /^Sign out( of Nuvio)?$/;
const SIGN_IN = /^(Connect Nuvio|Sign in to Nuvio)$/;
Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame() {} });
const PEOPLE = [{ profile_index: 1, name: "One", user_id: "made-up" }];
const plain = ({ children, onClick }: any) => createElement("button", { onClick }, children);
const row = ({ children, label }: any) => createElement("div", null, label, children);

/** What the card in the settings or the menu `file` offers. */
async function offers(file: string, name: string, ranOut: boolean, props: object = {}) {
  let signedOut = 0;
  const { [name]: View } = evaluateModule(
    file,
    quietImports({
      "lucide-react": icons,
      "../icons": icons,
      "../kit": { SettingRow: row },
      "../ui": { SButton: plain },
      "@/lib/i18n": { useT: () => (key: string) => key },
      "@/lib/settings": {
        useSettings: () => ({ settings: { accountProvider: "nuvio", uiLanguage: "en" } }),
      },
      "@/lib/profiles/privileges": { getSecondaryPrivileges: () => ({ canSignOutRoot: true }) },
      "@/lib/active-profile-id": {
        isNuvioProviderActive: () => true,
        activeProfileIsPrimary: () => true,
        isStremioActivePrimary: () => true,
      },
      "@/lib/view": { useView: () => ({ view: "home" }) },
      "@/lib/nuvio/nuvio-client": {
        loadNuvioState: () => ({ session: null, profiles: PEOPLE, activeProfileIndex: 1 }),
        nuvioSignInRanOut: () => ranOut,
      },
      "@/lib/nuvio/nuvio-auth": { signOutNuvio: () => signedOut++ },
      "@/chrome/account-menu/use-account-menu": { useAccountMenu: () => ctrl },
      "@/lib/social/unread-bridge": { getUnreadCount: () => 0, subscribeUnread: () => () => {} },
      "@/lib/social/presence": { PRESENCE_META: { online: {} } },
      "../preview-style": { usePreviewShape: () => "card" },
      "../hero-style": {
        ...Object.fromEntries(
          ["HEIGHTS", "RADII", "SCRIMS", "STYLES", "TEXTS"].map((n) => [`MIDNIGHT_HERO_${n}`, []]),
        ),
        HERO_STYLE_NAME: { plain: {} },
        useHero: () => ({ style: "plain" }),
      },
      "../detail-style": { MIDNIGHT_DETAIL_STYLES: [], useDetailStyle: () => "" },
      "../appearance": {
        MIDNIGHT_PALETTES: [],
        PALETTE_ACCENT: {},
        PALETTE_NAME: { plain: {} },
        useAppearance: () => ({ palette: "plain" }),
      },
      "../runtime": { useRuntime: () => ({}) },
    }),
  );
  let labels: string[] = [];
  await withDomPage(async (page) => {
    await page.render(createElement(View, props));
    const all = [...page.document.querySelectorAll("button")];
    labels = all.map((b) => (b.textContent ?? "").trim());
    await page.act(() => all.find((b) => SIGN_OUT.test((b.textContent ?? "").trim()))?.click());
  });
  return {
    signsIn: labels.some((l) => SIGN_IN.test(l)),
    signsOut: labels.some((l) => SIGN_OUT.test(l)),
    signedOut,
  };
}

const ctrl = {
  ref: { current: null },
  profiles: [],
  activeProfile: { id: "one", name: "One" },
  status: "online",
  menuOpen: true,
  setMenuOpen() {},
};

for (const [file, name, props] of [
  ["src/views/settings/account/nuvio-card.tsx", "NuvioCard", {}],
  ["src/chrome/account-menu/account-menu-panel.tsx", "AccountMenuPanel", { ctrl }],
  ["src/themes/midnight/components/MidnightAccountMenu.tsx", "MidnightAccountMenu", {}],
] as const)
  test(`${name} offers to sign out while the addons of an account are used without a sign-in`, async () => {
    const both = { signsIn: true, signsOut: true, signedOut: 1 };
    assert.deepEqual(await offers(file, name, true, props), both);
    const none = { signsIn: true, signsOut: false, signedOut: 0 };
    assert.deepEqual(await offers(file, name, false, props), none, "without an account");
  });
