import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";

const blank = new Proxy({}, { get: () => () => null }) as Record<string, unknown>;
const i18n = { useT: () => (text: string) => text };

const MENUS = {
  "More actions on a title page": () => {
    const { HeroActionOverflow } = evaluateModule("src/views/detail/hero-action-overflow.tsx", {
      "lucide-react": blank,
      "react-dom": { createPortal: (children: React.ReactNode) => children },
      "@/components/tv-modal-close": blank,
      "@/lib/download/downloads-store": { useDownloads: () => {}, activeDownloadFor: () => null },
      "@/lib/view": { useView: () => ({ openPicker: () => {} }) },
      "@/lib/i18n": i18n,
      "@/components/lists/add-to-list-menu": blank,
      "@/components/hover-tooltip": {
        HoverTooltip: ({ children }: { children: React.ReactNode }) => children,
      },
      "./overflow-sync-items": blank,
      "@/components/ui-icon": blank,
    });
    return () => (
      <HeroActionOverflow meta={{ id: "tt1", type: "movie", name: "One" }} hasTrailer canDownload />
    );
  },
  "a menu at the place of a click": () => {
    const { AnchoredMenu } = evaluateModule("src/components/anchored-menu.tsx", {
      "react-dom": { createPortal: (children: React.ReactNode) => children },
      "@/components/tv-modal-close": blank,
    });
    return function Page() {
      const [open, setOpen] = React.useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)} />
          <AnchoredMenu
            anchorRef={{ current: null }}
            open={open}
            onClose={() => setOpen(false)}
            position={{ x: 10, y: 10 }}
          >
            <button role="menuitem" />
          </AnchoredMenu>
        </>
      );
    };
  },
};

for (const [name, load] of Object.entries(MENUS)) {
  test(`${name} stays open while its own list scrolls, and goes when the page does`, async () => {
    await withDomPage(async ({ document, window, render, act }) => {
      Object.assign(globalThis, {
        requestAnimationFrame: window.requestAnimationFrame.bind(window),
        cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
      });
      const Page = load();
      await render(<Page />);
      const item = () => document.querySelector<HTMLElement>('[role="menuitem"]');
      await act(() => document.querySelector<HTMLElement>("button")!.click());
      assert.ok(item());
      const scroll = (el: Element) => act(() => void el.dispatchEvent(new window.Event("scroll")));
      await scroll(item()!.parentElement!);
      assert.ok(item(), "its own list");
      await scroll(document.getElementById("root")!);
      assert.equal(item() === null, true, "the page under it");
    });
  });
}
