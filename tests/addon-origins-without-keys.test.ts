import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";

const PREFIX = "harbor.addon_origins.";
const url = (id: string) => `https://${id}.example/debridkey=let-me-in/manifest.json`;
const base = (id: string) => `https://${id}.example/debridkey=let-me-in`;
const listed = (...ids: string[]) => ids.map((id) => ({ transportUrl: url(id), manifest: { id } }));
function notes() {
  const found = ["stremio.v1", "nuvio.v1", "v1"].map((name) => localStorage.getItem(PREFIX + name));
  assert.ok(found.every((text) => text && text.length > 2));
  return found.join("\n");
}

const older = (...ids: string[]) => JSON.stringify(ids.map((id) => ({ url: url(id), id })));
localStorage.setItem(`${PREFIX}stremio.v1`, older("films", "shared"));
const damaged = [null, { url: 7 }, ...JSON.parse(older("shows", "shared"))];
localStorage.setItem(`${PREFIX}nuvio.v1`, JSON.stringify(damaged));
localStorage.setItem(`${PREFIX}v1`, JSON.stringify({ [url("films")]: "stremio" }));

const { forgetNuvioOrigins, recordNuvioAddons, recordStremioAddons, resolveAddonOrigin } =
  await import("../src/lib/nuvio/nuvio-addon-registry.ts");
const origins = (...names: string[]) => names.map(resolveAddonOrigin);

test("notes with the addresses in them are written anew without", () => {
  assert.equal(notes().includes("let-me-in"), false);
  assert.deepEqual(origins(url("films"), base("shows"), url("shared"), url("other")), [
    "stremio",
    "nuvio",
    "both",
    "custom",
  ]);
});

test("the note of an addon tells its account by address and by id, never the address", () => {
  recordStremioAddons(listed("films", "shared"));
  recordNuvioAddons(listed("shows", "shared", "gone"));
  forgetNuvioOrigins([url("gone")]);
  assert.equal(notes().includes("let-me-in"), false);
  assert.deepEqual(origins(url("films"), base("films"), "FILMS"), [
    "stremio",
    "stremio",
    "stremio",
  ]);
  assert.deepEqual(origins(base("shows"), url("shared"), url("gone")), ["nuvio", "both", "custom"]);
  assert.equal(resolveAddonOrigin("https://films.example/debridkey=another"), "custom");
});

test("an addon that could not be read has its address for an id, which is not noted either", () => {
  recordStremioAddons(listed("films"));
  recordNuvioAddons([{ transportUrl: url("away"), manifest: { id: url("away") } }]);
  assert.equal(notes().includes("let-me-in"), false);
  assert.equal(resolveAddonOrigin(url("away")), "nuvio");
});

test("an older version, which wants a text for every address, can read the notes", () => {
  recordStremioAddons([...listed("films"), { transportUrl: "" }]);
  recordNuvioAddons(listed("shows"));
  for (const name of ["stremio.v1", "nuvio.v1"]) {
    const noted = JSON.parse(localStorage.getItem(PREFIX + name)!) as { url?: unknown }[];
    assert.ok(noted.length > 0);
    assert.ok(noted.every((note) => typeof note.url === "string"));
  }
});
