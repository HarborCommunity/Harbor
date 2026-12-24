import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test, { afterEach } from "node:test";
import { JSDOM } from "jsdom";
import * as icons from "lucide-react";
import * as React from "react";
import { createRoot } from "react-dom/client";
import * as jsx from "react/jsx-runtime";
import ts from "typescript";
import * as confirmations from "../src/lib/confirm-action.ts";

// Simkl can only delete a title from the whole library: its watched history and rating go with
// it. Every place that offers "Remove from list" has to say so first.

const dom = new JSDOM("<body><div id='app'></div></body>", { url: "http://localhost/" });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const t = (key: string, vars: Record<string, unknown> = {}) =>
  key.replace(/\{(\w+)\}/g, (_all, name) => String(vars[name]));
const target = { kind: "movie", ids: { imdb: "tt1" } };
let removed: unknown[] = [];

const mocks: Record<string, unknown> = {
  react: React,
  "react/jsx-runtime": jsx,
  "lucide-react": icons,
  "@/lib/i18n": { useT: () => t },
  "@/lib/confirm-action": confirmations,
  "@/lib/settings": { useSettings: () => ({ settings: { simklEnableUserRatings: false } }) },
  "@/lib/sfx": { SFX: { click() {}, close() {} } },
  "@/lib/simkl/provider": { useSimkl: () => ({ isConnected: true }) },
  "@/lib/simkl/ids": { resolveSimklTarget: async () => target },
  "@/lib/simkl/client": { SimklApiError: class extends Error {} },
  "@/lib/simkl/list-status": {
    clearSimklStatus: async (which: unknown) => void removed.push(which),
    loadSimklStatusMap: async () => new Map([["tt1", "completed"]]),
    statusForId: (map: Map<string, string>, id: string) => map.get(id) ?? null,
    MOVIE_STATUS_ORDER: ["completed"],
    SHOW_STATUS_ORDER: ["completed"],
    SIMKL_STATUS_LABELS: { completed: "Completed" },
  },
  "@/lib/anilist/provider": { useAnilist: () => ({ isConnected: false }) },
  "@/lib/mal/provider": { useMal: () => ({ isConnected: false }) },
  "@/lib/tracker-status-events": {
    useTrackerStatusVersion: () => 0,
    notifyTrackerStatusChanged() {},
  },
  "@/components/anchored-menu": {
    AnchoredMenu: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
      open ? children : null,
  },
  "@/components/hover-tooltip": {
    HoverTooltip: ({ children }: { children: React.ReactNode }) => children,
  },
  "./use-bp-focus": { currentBpFocus: () => null, setBpFocus() {} },
};

const loaded = new Map<string, Record<string, any>>();
/** The real file; what it does not get from `mocks` or from `real` is empty. */
const real = [
  "src/lib/simkl/removal-question.ts",
  "src/views/big-picture/bp-confirm.tsx",
  "src/views/big-picture/bp-back.ts",
  "src/views/big-picture/bp-i18n.ts",
  "src/views/mobile/mobile-detail/sheet-ui.tsx",
];
function load(file: string): Record<string, any> {
  const known = loaded.get(file);
  if (known) return known;
  const exports: Record<string, any> = {};
  loaded.set(file, exports);
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  new Function("require", "exports", code)((id: string) => {
    if (id in mocks) return mocks[id];
    const name = id.replace(/^@\//, "").replace(/^\.\//, "");
    const path = real.find((entry) => entry.replace(/\.tsx?$/, "").endsWith(`/${name}`));
    return path && existsSync(path) ? load(path) : {};
  }, exports);
  return exports;
}

let root = createRoot(document.getElementById("app")!);
let opened = 0;
/** Opened anew each time, as a menu is. */
const show = (element: React.ReactElement) =>
  React.act(async () => {
    root.render(<React.Fragment key={++opened}>{element}</React.Fragment>);
  });
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((entry) => entry.textContent!.includes(label));
async function press(label: string) {
  const found = button(label);
  assert.ok(found, `no button "${label}"`);
  await React.act(async () => found.click());
}
/** What stands in the question, wherever it is asked. */
const asked = () => {
  const state = confirmations.getConfirmActionState();
  return state.open ? state.message : (document.body.textContent ?? "");
};
const answer = (yes: boolean) =>
  React.act(async () => confirmations.resolveConfirmAction(yes)) as Promise<void>;

afterEach(async () => {
  await answer(false);
  await React.act(async () => root.unmount());
  root = createRoot(document.getElementById("app")!);
  removed = [];
});

const pages: Array<[string, () => Promise<void>]> = [
  [
    "the title page",
    async () => {
      const { AddToSimklButton } = load("src/views/detail/add-to-simkl-button.tsx");
      await show(<AddToSimklButton harborId="tt1" title="Heat" type="movie" />);
      await press("Completed");
    },
  ],
  [
    "the overflow menu of the title page",
    async () => {
      const { SimklMenuItems } = load("src/views/detail/overflow-sync-items.tsx");
      await show(<SimklMenuItems harborId="tt1" type="movie" onAction={() => {}} />);
      await press("Simkl");
    },
  ],
];

for (const [where, open] of pages) {
  test(`${where}: removing from Simkl asks, and names what goes`, async () => {
    await open();
    await press("Remove from list");
    assert.deepEqual(removed, [], "nothing is removed before the answer");
    assert.match(asked(), /watched history.*rating/i);
    assert.equal(confirmations.getConfirmActionState().destructive, true);
    await answer(false);
    assert.deepEqual(removed, [], "no is no");
    await open();
    await press("Remove from list");
    await answer(true);
    assert.deepEqual(removed, [target]);
  });
}

test("the big picture: removing from Simkl asks, and names what goes", async () => {
  const { useBpTrackers } = load("src/views/big-picture/use-bp-trackers.ts");
  const { BpStatusDialog } = load("src/views/big-picture/bp-status-dialog.tsx");
  let closed = 0;
  const Page = () => {
    const [tracker] = useBpTrackers({ meta: { id: "tt1", type: "movie" }, isMovie: true });
    return tracker?.remove ? <BpStatusDialog tracker={tracker} onClose={() => closed++} /> : null;
  };
  await show(<Page />);
  await press("Remove from list");
  assert.deepEqual(removed, []);
  assert.match(asked(), /watched history.*rating/i);
  await press("Cancel");
  assert.deepEqual(removed, []);
  assert.equal(closed, 0, "back in the list of choices");
  await press("Remove from list");
  await press("Remove from Simkl");
  assert.deepEqual(removed, [target]);
  assert.equal(closed, 1);
});

test("the big picture: a tracker without that loss is removed at once", async () => {
  const { BpStatusDialog } = load("src/views/big-picture/bp-status-dialog.tsx");
  let gone = 0;
  await show(
    <BpStatusDialog
      tracker={{ name: "AniList", choices: [], status: null, remove: () => gone++ }}
      onClose={() => {}}
    />,
  );
  await press("Remove from list");
  assert.equal(gone, 1);
});

test("the phone: removing from Simkl asks, and names what goes", async () => {
  const { TrackGroup } = load("src/views/mobile/mobile-detail/track-group.tsx");
  const sent: unknown[] = [];
  await show(
    <TrackGroup
      trackers={{ simkl: true, mal: true }}
      isAnime
      isSeriesLike
      reduced
      send={(op: unknown) => sent.push(op) > 0}
    />,
  );
  await press("Simkl");
  await press("Remove from Simkl");
  assert.deepEqual(sent, []);
  assert.match(asked(), /watched history.*rating/i);
  await press("Cancel");
  assert.deepEqual(sent, []);
  assert.doesNotMatch(asked(), /watched history.*rating/i);
  await press("Remove from Simkl");
  const yes = [...document.querySelectorAll('[role="alertdialog"] button')].at(-1);
  await React.act(async () => (yes as HTMLButtonElement).click());
  assert.deepEqual(sent, [{ kind: "simkl", status: null }]);
  assert.doesNotMatch(asked(), /watched history.*rating/i);
  await press("MyAnimeList");
  await press("Remove from MyAnimeList");
  assert.deepEqual(sent.at(-1), { kind: "mal", status: null });
});
