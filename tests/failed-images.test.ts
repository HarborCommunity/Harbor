import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { hideFailedImages } from "../src/lib/failed-images.ts";

test("a decorative picture that failed is hidden until it loads, one with alt text stays", () => {
  const { window } = new JSDOM('<img id="art" alt=""><img id="logo" alt="Dune">');
  Object.defineProperty(globalThis, "HTMLImageElement", {
    configurable: true,
    value: window.HTMLImageElement,
  });
  const { document } = window;
  hideFailedImages(document);
  const art = document.getElementById("art")!;
  const logo = document.getElementById("logo")!;
  art.dispatchEvent(new window.Event("error"));
  logo.dispatchEvent(new window.Event("error"));
  assert.equal(art.hasAttribute("data-failed"), true);
  assert.equal(logo.hasAttribute("data-failed"), false);
  art.dispatchEvent(new window.Event("load"));
  assert.equal(art.hasAttribute("data-failed"), false);
});
