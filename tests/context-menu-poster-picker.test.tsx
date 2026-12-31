import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { JSDOM } from "jsdom";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import * as icons from "lucide-react";
import "./_localstorage-stub.ts";
import * as client from "@/lib/providers/tmdb/tmdb-client";
import * as images from "@/lib/providers/tmdb/tmdb-images";
import * as rank from "@/lib/providers/tmdb/tmdb-image-lang";
import { t as translate } from "@/lib/i18n";
import * as choices from "@/components/context-menu/poster-choices";
import * as grid from "@/components/context-menu/poster-grid";
import * as dragScroll from "@/lib/use-drag-scroll";
import { waitFor } from "./helpers/bounded-wait";
import { withDomPage } from "./helpers/module-dom";

// Exercise the actual picker, language ranking and source resolver without live requests.
function load(path: string, deps: Record<string, unknown>) {
  const code = ts.transpileModule(
    readFileSync(new URL("../src/" + path, import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  ).outputText;
  const exports: Record<string, any> = {};
  new Function("require", "exports", code)((id: string) => deps[id] ?? {}, exports);
  return exports;
}

test("cached posters survive a failed lookup and retry opens every language without losing selection", async (t) => {
  const dom = new JSDOM("<div id='root'></div>", { url: "https://example.org" });
  const globals = {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
    IntersectionObserver: class {
      observe() {}
      disconnect() {}
    },
  };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  Object.assign(globalThis, globals);
  const root = createRoot(document.getElementById("root")!);
  try {
    const source = load("components/context-menu/poster-source.ts", {
      "@/lib/providers/anime-format": { animeArtworkKind: () => "movie" },
    });
    localStorage.setItem("harbor.settings", JSON.stringify({ tmdbImageLangs: ["de", "fr", "en"] }));
    client.setTmdbLanguage("de-DE");
    const requests: URL[] = [];
    const offline = Promise.withResolvers<Response>();
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        dom.window.location.href,
      );
      requests.push(url);
      const filtered =
        url.searchParams.has("language") || url.searchParams.has("include_image_language");
      if (!filtered && requests.length === 2) return offline.promise;
      const languages = filtered ? ["de", "fr", "en"] : ["es", "en", "fr", "de", "fr"];
      return Response.json({
        posters: languages.map((iso_639_1, i) => ({
          iso_639_1,
          file_path: "/" + iso_639_1 + ".jpg",
          vote_average: 10 - i,
          width: 1000,
          height: 1500,
        })),
      });
    });
    const base = client.IMG;
    const meta = {
      id: "tmdb:movie:52",
      type: "movie",
      name: "千と千尋の神隠し",
      originalLanguage: "de",
      poster: base + "/w342/default.jpg",
    };
    // Browsing a title may already have cached a language-filtered response.
    const automatic = await images.fetchMovieAssets("fixture", meta.id, "de");
    assert.equal(automatic?.posters?.length, 3);
    let pin = base + "/w342/old.jpg";
    let fail = true,
      closed = false,
      download = "";
    const { PosterPicker } = load("components/context-menu/poster-picker.tsx", {
      react: React,
      "react/jsx-runtime": jsx,
      "lucide-react": icons,
      "../modal-shell": {
        ModalShell: ({ children }: React.PropsWithChildren) => children,
        useModalExit: (close: () => void) => ({ close, closing: false }),
      },
      "@/lib/i18n": {
        t: (s: string) => s,
        useT: () => (key: string, vars: Record<string, string | number>) =>
          vars ? translate(key, vars) : key,
        useUiLanguage: () => "en",
      },
      "@/lib/keyboard-navigation": { advanceFocus: (button: HTMLElement) => button.focus() },
      "@/lib/use-drag-scroll": dragScroll,
      "@/lib/settings": { useSettings: () => ({ settings: { tmdbKey: "fixture" } }) },
      "@/lib/title-poster": {
        useTitlePoster: () => pin,
        clearTitlePoster: () => {
          pin = "";
          return true;
        },
        setTitlePoster: (id: string, url: string) => {
          assert.equal(id, meta.id);
          if (fail) return false;
          pin = url;
          return true;
        },
      },
      "@/lib/download/save-binary": {
        saveImageToDisk: async (_url: string, name: string) => {
          download = name;
          return { saved: true };
        },
      },
      "@/lib/providers/tmdb/tmdb-client": client,
      "@/lib/providers/tmdb/tmdb-image-lang": rank,
      "./poster-source": source,
      "./poster-choices": choices,
      "./poster-grid": grid,
      "@/lib/providers/tmdb/tmdb-images": images,
    });
    await React.act(async () =>
      root.render(
        <PosterPicker
          meta={meta}
          onClose={() => {
            closed = true;
          }}
        />,
      ),
    );
    const click = async (button: HTMLElement) =>
      React.act(async () => {
        button.click();
      });
    const action = (label: string) =>
      [...document.querySelectorAll("button")].find((b) => b.textContent === label)!;
    const chip = (name: string) =>
      [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith(name))!;
    const settle = () =>
      React.act(async () => new Promise<void>((resolve) => setImmediate(resolve)));
    await waitFor(() => requests.length === 2, "the unfiltered request", settle);
    const cached = document.querySelector<HTMLImageElement>('[data-poster$="/fr.jpg"] img')!;
    assert.ok(cached);
    await React.act(async () => {
      cached.dispatchEvent(new dom.window.Event("load"));
    });
    await click(cached.closest("button")!);
    await React.act(async () => offline.resolve(new Response(null, { status: 403 })));
    await waitFor(() => !!action("Retry"), "the retry button", settle);
    assert.ok(cached.isConnected);
    assert.equal(cached.closest("button")?.getAttribute("aria-pressed"), "true");
    assert.equal(action("poster.confirm").disabled, false);
    await click(action("Retry"));
    await waitFor(() => !!chip("Spanish"), "the poster choices", settle);
    assert.ok(cached.isConnected);
    assert.equal(cached.closest("button")?.getAttribute("aria-pressed"), "true");
    assert.equal(document.querySelector("[data-tv-nav-zone]"), null);
    assert.equal(chip("poster.preferred").getAttribute("aria-pressed"), "true");
    assert.equal(document.querySelector('[data-poster$="/es.jpg"]'), null);
    assert.equal(chip("Spanish").textContent?.trim().slice(-1), "1");
    await click(chip("All"));
    const items = [...document.querySelectorAll<HTMLElement>("[data-poster]")];
    assert.deepEqual(
      items.slice(1, 5).map((i) => i.dataset.poster?.split("/").pop()),
      ["de.jpg", "fr.jpg", "en.jpg", "es.jpg"],
    );
    assert.equal(items.length, 6);
    assert.equal(requests.length, 3);
    assert.equal(requests[2].href, requests[1].href);
    assert.ok(requests[1].pathname.endsWith("/movie/52/images"));
    assert.equal(requests[1].searchParams.has("language"), false);
    assert.equal(requests[1].searchParams.has("include_image_language"), false);
    assert.equal(await images.fetchMovieAssets("fixture", meta.id, "de"), automatic);
    await click(chip("Spanish"));
    const spanish = document.querySelector<HTMLElement>("[data-poster]")!;
    assert.equal(document.querySelectorAll("[data-poster]").length, 1);
    assert.ok(spanish.textContent?.includes("Spanish"));
    const pick = spanish.querySelector("button")!;
    assert.match(pick.getAttribute("aria-label")!, /Spanish.*1.*1/);
    assert.match(pick.title, /1000.*1500/);
    const img = spanish.querySelector("img")!;
    await React.act(async () => {
      img.dispatchEvent(new dom.window.Event("load"));
    });
    await click(spanish.querySelector('button[title="Download"]')!);
    assert.equal(download, meta.name + "-poster-5");
    await click(action("poster.restore"));
    assert.equal(pin, "");
    assert.equal(closed, false);
    await click(pick);
    assert.equal(document.activeElement, action("poster.confirm"));
    pick.focus();
    await click(pick);
    assert.ok(
      document.activeElement === action("poster.confirm"),
      "reselecting still reaches Confirm",
    );
    await click(action("poster.confirm"));
    assert.ok(document.body.textContent?.includes("Could not save changes."));
    assert.equal(closed, false);
    fail = false;
    await click(action("poster.confirm"));
    assert.equal(pin, base + "/w342/es.jpg");
    assert.equal(closed, true);
    await React.act(async () => root.unmount());
    assert.equal(img.hasAttribute("src"), false);
  } finally {
    client.setTmdbLanguage("");
    localStorage.removeItem("harbor.settings");
    dom.window.close();
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("foreign language groups use vote count and average and keep textless posters distinct", () => {
  const entries = [
    { file_path: "/single.jpg", iso_639_1: "es", vote_count: 1, vote_average: 10 },
    { file_path: "/plain.jpg", iso_639_1: null },
    { file_path: "/german.jpg", iso_639_1: "de", vote_count: 20, vote_average: 7 },
    { file_path: "/popular.jpg", iso_639_1: "es", vote_count: 200, vote_average: 5.5 },
    { file_path: "/low.jpg", iso_639_1: "es", vote_count: 200, vote_average: 2 },
  ];
  const result = choices.posterChoices(entries, "ja", undefined, [], new Set(), "en", translate);
  assert.deepEqual(
    result.all.map((item) => item.url.split("/").at(-1)),
    ["plain.jpg", "german.jpg", "popular.jpg", "low.jpg", "single.jpg"],
  );
  assert.equal(result.groups[0].language, translate("poster.noText"));
  assert.equal(result.groups.at(-1)?.items.length, 3);
});

test("foreign cached alternatives stay visible when the only preferred poster is the current one", () => {
  const current = client.IMG + "/w342/current.jpg";
  const result = choices.posterChoices(
    [{ file_path: "/cached.jpg", iso_639_1: "ja" }],
    undefined,
    current,
    [current],
    new Set(),
    "en",
    translate,
  );
  assert.equal(result.preferred.length, 0);
  assert.deepEqual(
    result.all.map((poster) => poster.url),
    [current, client.IMG + "/w342/cached.jpg"],
  );
});

test("large poster lists page through all files and apply a late original language", async () => {
  const posters = Array.from({ length: 600 }, (_, i) => ({
    file_path: "/" + i + ".jpg",
    iso_639_1: i < 40 ? "en" : i === 40 ? "ja" : i === 41 ? null : "es",
  }));
  const detail = Promise.withResolvers<string>();
  const { PosterPicker } = load("components/context-menu/poster-picker.tsx", {
    react: React,
    "react/jsx-runtime": jsx,
    "lucide-react": icons,
    "../modal-shell": {
      ModalShell: ({ children }: React.PropsWithChildren) => children,
      useModalExit: (close: () => void) => ({ close, closing: false }),
    },
    "@/lib/i18n": { useT: () => translate, useUiLanguage: () => "en" },
    "@/lib/settings": { useSettings: () => ({ settings: { tmdbKey: "fixture" } }) },
    "@/lib/title-poster": { useTitlePoster: () => undefined },
    "@/lib/use-drag-scroll": dragScroll,
    "@/lib/providers/tmdb/tmdb-client": client,
    "@/lib/providers/tmdb/tmdb-images": {
      cachedPosterChoices: () => [],
      fetchPosterChoices: async () => posters,
      fetchPosterOriginalLanguage: () => detail.promise,
    },
    "./poster-source": { posterSource: async () => ({ id: "tmdb:tv:850" }) },
    "./poster-choices": choices,
    "./poster-grid": grid,
  });
  await withDomPage(async ({ document, render, act }) => {
    await render(<PosterPicker meta={{ id: "tmdb:tv:850", name: "Example" }} onClose={() => {}} />);
    const tiles = () => [...document.querySelectorAll<HTMLElement>("[data-poster]")];
    const chip = (name: string) =>
      [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith(name))!;
    const next = () => document.querySelector<HTMLButtonElement>('button[aria-label="Next page"]')!;
    assert.equal(tiles().length, 24);
    await act(() => detail.resolve("ja"));
    await act(() => next().click());
    assert.equal(tiles().length, 18);
    assert.equal(tiles().at(-2)?.dataset.poster, client.IMG + "/w342/40.jpg");
    await act(() => chip(translate("poster.noText")).click());
    assert.equal(tiles().length, 1);
    assert.equal(tiles()[0].dataset.poster, client.IMG + "/w342/41.jpg");
    await act(() => chip(translate("All")).click());
    const seen = new Set<string>();
    for (let page = 0; page < 25; page++) {
      const pageTiles = tiles();
      assert.equal(pageTiles.length, 24);
      for (const tile of pageTiles) seen.add(tile.dataset.poster!);
      if (page < 24) await act(() => next().click());
    }
    assert.equal(seen.size, 600);
    assert.equal(next().disabled, true);
  });
});
