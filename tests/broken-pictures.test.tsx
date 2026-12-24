import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";

const words = { "@/lib/i18n": { useT: () => (text: string) => text } };
const claim = () => {};
const Box = ({ leading, icon, children }: Record<string, React.ReactNode>) => (
  <div>
    {leading}
    {icon}
    {children}
  </div>
);

test("a badge that cannot be loaded leaves its place free, without the broken-picture sign", async () => {
  await withDomPage(async ({ document, window, render, act }) => {
    const { SupportPanel } = evaluateModule(
      "src/views/settings/support-panel.tsx",
      new Proxy({ ...words } as Record<string, unknown>, {
        get: (all, name: string) =>
          all[name] ??
          (name.endsWith(".png")
            ? { default: name }
            : name.endsWith("badge-catalog")
              ? { badgeIconUrl: (badge: string) => `badge:${badge}` }
              : new Proxy({}, { get: () => Box })),
        has: () => true,
      }),
    );
    await render(<SupportPanel />);
    const badges = () => [...document.querySelectorAll<HTMLImageElement>('img[src^="badge:"]')];
    assert.equal(badges().length, 3);
    assert.ok(badges().every((image) => image.style.visibility === ""));
    await act(() => badges().forEach((image) => image.dispatchEvent(new window.Event("error"))));
    assert.deepEqual(
      badges().map((image) => image.style.visibility),
      ["hidden", "hidden", "hidden"],
    );
  });
});

test("a spotlight whose picture cannot be loaded shows the plain card", async () => {
  await withDomPage(async ({ document, window, render, act }) => {
    const { SpotlightSection } = evaluateModule("src/views/filter/spotlight-section.tsx", {
      ...words,
      "@/components/pick-card": { PickCard: () => null },
      "@/components/row": {
        Row: Box,
        RowSkeletonCard: () => null,
        usePosterRow: () => ({ shape: "poster" }),
      },
      "@/lib/feed/seen-ids": { useClaimSeenIds: () => claim },
      "@/lib/feed/tags": { genreEquivalents: (id: number) => [id] },
      "@/lib/providers/tmdb": {
        creditToMeta: (credit: { id: number }) => ({ id: String(credit.id) }),
        tmdbPersonIdByName: async () => 5,
        tmdbPerson: async () => ({
          profilePath: "/face.jpg",
          crew: [],
          cast: [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({
            id,
            poster: "p",
            mediaType: "movie",
            genreIds: [878],
          })),
        }),
      },
      "@/lib/settings": { useSettings: () => ({ settings: { tmdbKey: "a key" } }) },
      "@/lib/view": { useView: () => ({ openPerson() {} }) },
      "./spotlight-gate": {
        SPOTLIGHT_SELF_TIMEOUT_MS: 1000,
        SpotlightGateContext: React.createContext({ markDone() {} }),
      },
    });
    const spotlight = { name: "Somebody", sub: "Director", dept: "Acting" };
    await render(<SpotlightSection spotlight={spotlight} genreId={878} />);
    const face = document.querySelector("img");
    assert.ok(face);
    await act(() => void face.dispatchEvent(new window.Event("error")));
    assert.ok(!document.querySelector("img"));
    assert.ok(document.querySelector("button"));
  });
});
