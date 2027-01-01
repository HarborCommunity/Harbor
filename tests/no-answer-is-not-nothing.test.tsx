import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";
import { act } from "./helpers/picker-dom.tsx";
import { openHarbor } from "./helpers/harbor-page.tsx";
import { settle } from "./helpers/window-keys.tsx";
import { wholePage } from "./helpers/whole-page.tsx";

// TMDB cannot be reached for a moment, or sends something that nobody can read.

window.Element.prototype.scrollBy = () => {};
const { ServiceView } = await import("@/views/service");
const { PersonView } = await import("@/views/person");

const film = { id: 9, title: "Paddington", name: "Paddington", poster_path: "/9.jpg" };
const person = { id: 7, name: "Ben Whishaw", known_for_department: "Acting" };
/** What TMDB says to a key that it does not know. */
const REFUSED = { status_code: 7 };
type Tmdb = (path: string) => unknown;
const noConnection: Tmdb = () => {
  throw new TypeError("Failed to fetch");
};

/** A page, with what TMDB says. That can change while the page is open. */
async function shown(t: TestContext, page: ReactNode, says: Tmdb, tmdbKey = "made-up") {
  const tmdb = { says };
  const view = await openHarbor(wholePage(page), () => {
    localStorage.clear();
    localStorage.setItem("harbor.settings.shared", JSON.stringify({ tmdbKey }));
    globalThis.fetch = (async (input: string) => {
      const { hostname, pathname } = new URL(String(input), "http://localhost");
      if (hostname !== "api.themoviedb.org") return Response.json({});
      const said = tmdb.says(pathname);
      const status = said === REFUSED ? 401 : said === null ? 503 : 200;
      return Response.json(said, { status });
    }) as typeof fetch;
  });
  t.after(view.unmount);
  await settle(3_000);
  return tmdb;
}
const text = () => document.querySelector("main")!.textContent!;
const alert = () => document.querySelector('main [role="alert"]')?.textContent ?? "";
async function press(name: string) {
  const all = [...document.querySelectorAll<HTMLButtonElement>("main button")];
  await act(() => all.find((button) => button.textContent === name)!.click());
  await settle(3_000);
}

test("the page of a service does not say that nothing is there when nobody has answered", async (t) => {
  const tmdb = await shown(t, <ServiceView service="netflix" />, noConnection);
  assert.match(alert(), /Could not load results/);
  assert.doesNotMatch(text(), /Nothing matched/);
  tmdb.says = () => ({ results: [film] });
  await press("Try again");
  assert.equal(alert(), "");
  assert.match(text(), /Paddington/);
});

test("the page of a service still says so when really nothing is there", async (t) => {
  await shown(t, <ServiceView service="netflix" />, () => ({ results: [] }));
  assert.equal(alert(), "");
  assert.match(text(), /Nothing matched this filter/);
});

test("nor when only the films were answered, or TMDB is out of order", async (t) => {
  const tmdb = await shown(t, <ServiceView service="netflix" />, (path) =>
    path.endsWith("/movie") ? { results: [] } : noConnection(path),
  );
  assert.match(alert(), /Could not load results/);
  tmdb.says = () => null;
  await press("Try again");
  assert.match(alert(), /Could not load results/);
});

test("without a key the page of a service asks for one", async (t) => {
  await shown(t, <ServiceView service="netflix" />, noConnection, "");
  assert.equal(alert(), "");
  assert.match(text(), /Add a TMDB key/);
});

test("a key that TMDB refuses counts as none, as on the other pages", async (t) => {
  await shown(t, <ServiceView service="netflix" />, () => REFUSED, "refused");
  assert.equal(alert(), "");
  assert.match(text(), /Add a TMDB key/);
});

test("one kind of titles that did not come does not hide the other one", async (t) => {
  await shown(t, <ServiceView service="netflix" />, (path) =>
    path.endsWith("/movie") ? { results: [film] } : noConnection(path),
  );
  assert.equal(alert(), "");
  assert.match(text(), /Paddington/);
});

test("a category that did not come says so as well", async (t) => {
  await shown(t, <ServiceView service="netflix" />, () => ({ results: [film] }));
  const page = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) =>
    String(input).includes("with_genres") ? noConnection("") : page(input, init)) as typeof fetch;
  await press("Comedy");
  assert.match(alert(), /Could not load results/);
});

test("the page of a person does not wait for ever for an answer that nobody can read", async (t) => {
  const tmdb = await shown(t, <PersonView personId={7} />, () => ({
    ...person,
    combined_credits: { cast: [null], crew: 5 },
  }));
  assert.match(alert(), /Could not load this profile/);
  tmdb.says = () => ({ ...person, combined_credits: { cast: [], crew: [] } });
  await press("Try again");
  assert.equal(alert(), "");
  assert.match(text(), /Ben Whishaw/);
});
