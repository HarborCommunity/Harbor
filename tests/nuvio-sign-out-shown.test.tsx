import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import * as icons from "lucide-react";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const SIGN_OUT = /^Sign out( of Nuvio)?$/;
const SIGN_IN = /^(Connect Nuvio|Sign in to Nuvio)$/;
Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame() {} });
const PEOPLE = [{ profile_index: 1, name: "One", user_id: "made-up" }];
const plain = ({ children, onClick }: any) => createElement("button", { onClick }, children);
const row = ({ children, label, desc }: any) =>
  createElement("div", null, label, createElement("p", null, desc), children);
const EXPIRED =
  "Your Nuvio sign-in has expired. Its addons stay in use on this device until you sign out.";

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
      "@/lib/auth": { useAuth: () => ({ authKey: null }) },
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
  let said = "";
  await withDomPage(async (page) => {
    await page.render(createElement(View, props));
    const all = [...page.document.querySelectorAll("button")];
    said = page.document.body.textContent ?? "";
    labels = all.map((b) => (b.textContent ?? "").trim());
    await page.act(() => all.find((b) => SIGN_OUT.test((b.textContent ?? "").trim()))?.click());
  });
  return {
    signsIn: labels.some((l) => SIGN_IN.test(l)),
    signsOut: labels.some((l) => SIGN_OUT.test(l)),
    signedOut,
    said,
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
    const { said, ...ranOut } = await offers(file, name, true, props);
    assert.deepEqual(ranOut, { signsIn: true, signsOut: true, signedOut: 1 });
    assert.ok(said.length > 0);
    const { said: _, ...without } = await offers(file, name, false, props);
    const none = { signsIn: true, signsOut: false, signedOut: 0 };
    assert.deepEqual(without, none, "without an account");
  });

test("the Nuvio settings say that the sign-in ran out and that its addons are still used", async () => {
  for (const [card, name] of [
    ["nuvio-card", "NuvioCard"],
    ["nuvio-synced-addons-card", "NuvioSyncedAddonsCard"],
  ]) {
    const file = `src/views/settings/account/${card}.tsx`;
    const { said } = await offers(file, name, true);
    assert.ok(said.includes(EXPIRED), said);
    assert.doesNotMatch(said, /Connect your Nuvio account first|Sign in or link/);
    assert.ok(!(await offers(file, name, false)).said.includes(EXPIRED));
  }
  for (const { code } of LANGUAGES) {
    const { default: words } = await import(`../src/lib/i18n/locales/${code}.ts`);
    assert.equal(words[EXPIRED] === EXPIRED, code === "en", code);
    assert.ok(words[EXPIRED], code);
  }
});
