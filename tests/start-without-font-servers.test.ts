import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";

const hosts = ({ window }: JSDOM) =>
  [...window.document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
    .map((sheet) => new URL(sheet.href, "https://tauri.localhost").host)
    .filter((host) => host !== "tauri.localhost")
    .sort();

for (const page of ["index.html", "index-tv.html"]) {
  const html = readFileSync(new URL(`../${page}`, import.meta.url), "utf8");

  test(`${page} does not wait for the servers that have the fonts`, () => {
    // A stylesheet written into the page holds back its first picture and every script.
    assert.deepEqual(hosts(new JSDOM(html)), []);
  });

  test(`${page} asks for the fonts all the same`, () => {
    const started = new JSDOM(html, {
      runScripts: "dangerously",
      url: "https://tauri.localhost/",
    });
    assert.deepEqual(hosts(started), ["api.fontshare.com", "fonts.googleapis.com"]);
    started.window.close();
  });
}
