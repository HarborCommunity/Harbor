import assert from "node:assert/strict";
import test from "node:test";
import { act } from "./helpers/picker-dom.tsx";
import { wholePage } from "./helpers/whole-page.tsx";
import { later } from "./helpers/window-keys.tsx";

Object.assign(globalThis, { __APP_VERSION__: "0.0.0", self: window, Image: class {} });
const { createRoot } = await import("react-dom/client");
const { inApp } = await import("./helpers/in-app.tsx");
const { AnimeView } = await import("@/views/anime");

// Every server answers. Together they know a single title, the top of the page needs three.
const only = { id: 1, idMal: 1, title: { romaji: "Only" }, coverImage: {}, format: "TV" };
globalThis.fetch = async (address) =>
  Response.json({
    items: [],
    data: String(address).includes("graphql") ? { Page: { media: [only] } } : [],
  });

test("Anime blames no server when all have answered with too few titles for the top", async (t) => {
  localStorage.clear();
  const root = createRoot(document.getElementById("root")!);
  t.after(() => act(() => root.unmount()));
  await act(() => root.render(inApp(wholePage(<AnimeView active />))));
  await later(60);
  assert.equal(document.querySelector("main [role='alert']") === null, true);
  assert.equal(document.querySelector("main .harbor-anime-hero") === null, true);
});
