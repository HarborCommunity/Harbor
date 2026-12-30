import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { createPortal } from "react-dom";
import { act, draw } from "./helpers/picker-dom.tsx";
import { loadSource } from "./helpers/load-source.ts";
import { handleRemotePointer, hideRemotePointer } from "../src/lib/remote/host-pointer.ts";
import * as gate from "../src/themes/midnight/preview-gate.ts";

const { MidnightHoverPreview } = loadSource(
  "src/themes/midnight/components/MidnightHoverPreview.tsx",
  {
    react: React,
    "react/jsx-runtime": jsx,
    "react-dom": { createPortal },
    "@/components/ratings/friend-review-badges": { FriendReviewBadges: () => null },
    "@/lib/hover-preview/preview-data": {
      assemblePreviewData: (meta: unknown) => ({
        data: () => ({ meta, art: {}, resume: null }),
        onFinal() {},
        markOpened() {},
        cancel() {},
      }),
    },
    "@/lib/settings": {
      useSettings: () => ({ settings: { hoverPreviewEnabled: true, cardHoverStyle: "default" } }),
    },
    "@/lib/theme": { activeLayout: () => "midnight" },
    "@/lib/view": { useView: () => ({ player: null, picker: null, chromeHidden: false }) },
    "@/lib/search-context": { useSearchOpen: () => false },
    "@/lib/context-menu": { useContextMenu: () => ({ state: null }) },
    "@/lib/i18n": { useT: () => (s: string) => s },
    "../preview-gate": gate,
    "../preview-style": { usePreviewShape: () => "front" },
    "../preview-language": { usePreviewLanguage: () => ({}) },
  },
) as { MidnightHoverPreview: React.ComponentType };

test("Midnight stays open across the portal and closes when the trackpad leaves or disconnects", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  window.setTimeout = globalThis.setTimeout as unknown as typeof window.setTimeout;
  window.clearTimeout = globalThis.clearTimeout as typeof window.clearTimeout;
  Object.assign(globalThis, {
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  });
  t.mock.method(window, "matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  function Card({ meta }: { meta: { id: string; type: string; name: string } }) {
    return (
      <button data-media-card>
        <span data-preview-anchor>{meta.name}</span>
      </button>
    );
  }
  const view = await draw(
    <>
      <Card meta={{ id: "a", type: "movie", name: "A" }} />
      <MidnightHoverPreview />
      <aside />
    </>,
  );
  const anchor = document.querySelector<HTMLElement>("[data-preview-anchor]")!;
  anchor.getBoundingClientRect = () => new window.DOMRect(50, 200, 120, 180);
  const panel = () => document.querySelector<HTMLElement>("[data-midnight-preview]");
  const hits = new Map<number, Element>();
  let x = window.innerWidth / 2;
  // Old coordinates keep pointing to the old tile, even after a move to the sidebar.
  document.elementFromPoint = (at) => hits.get(at) ?? null;
  const move = (el: Element) =>
    act(async () => {
      x += 4;
      hits.set(x, el);
      handleRemotePointer({ action: "pointer", phase: "move", dx: 2, dy: 1 }, 7);
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
    });
  const settle = () =>
    act(() => {
      t.mock.timers.tick(1600);
      t.mock.timers.tick(500);
    });
  try {
    await move(anchor);
    await settle();
    assert.ok(panel());
    await move(panel()!);
    await settle();
    assert.ok(panel()?.hasAttribute("data-remote-hover"));
    await move(document.querySelector("aside")!);
    await settle();
    assert.ok(!panel(), "left the panel");
    await move(anchor);
    await settle();
    assert.ok(panel());
    await act(() => hideRemotePointer(7));
    await settle();
    assert.ok(!panel(), "disconnected over the poster");
  } finally {
    hideRemotePointer();
    await view.unmount();
  }
});
