import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { withDomPage, type DomPage } from "./helpers/module-dom";
import { madeUpSimkl, startHarbor, type Title } from "./helpers/made-up-simkl";

// Simkl answers late, not at all, or that it does not know a title. None of that may look like
// "not on your list", because a click on "Add to Simkl" then moves the title to Plan to Watch.

type Harbor = ReturnType<typeof startHarbor>;
type Kind = { harborId: string; type: "movie" | "series" };

const series: Title = { type: "show", ids: { simkl: 1, imdb: "tt100", tmdb: "100" } };
const titles: [string, Kind, Title][] = [
  ["a series", { harborId: "tt100", type: "series" }, series],
  ["a series from TMDB", { harborId: "tmdb:tv:100", type: "series" }, series],
  [
    "a film",
    { harborId: "tmdb:movie:7", type: "movie" },
    { type: "movie", ids: { simkl: 2, imdb: "tt7", tmdb: "7" } },
  ],
  [
    "an anime",
    { harborId: "kitsu:5", type: "series" },
    { type: "anime", ids: { simkl: 3, mal: 1005 } },
  ],
];

let closed = 0;

/** The two places on a title page: its button, and its menu when the window is narrow. */
const places = [
  {
    name: "the button",
    label: "",
    element: (harbor: Harbor, kind: Kind) => {
      const { AddToSimklButton } = harbor.load("src/views/detail/add-to-simkl-button.tsx");
      return <AddToSimklButton {...kind} title="Made up" />;
    },
  },
  {
    name: "the menu",
    label: "Simkl  ·  ",
    element: (harbor: Harbor, kind: Kind) => {
      const { SimklMenuItems } = harbor.load("src/views/detail/overflow-sync-items.tsx");
      return <SimklMenuItems {...kind} title="Made up" onAction={() => closed++} />;
    },
  },
];
const show = (place: (typeof places)[number], harbor: Harbor, kind: Kind) =>
  harbor.open(place.element(harbor, kind));
const [, KIND] = titles[0];
const watched = (status?: string) => madeUpSimkl({ ...structuredClone(series), status });
const inPage = (run: (page: DomPage) => Promise<void>) => () =>
  withDomPage(async (page) => {
    // A message on the page goes after five seconds, which is long after the test.
    const { setTimeout } = globalThis;
    const short = (done: () => void, ms = 0) => (ms > 1000 ? 0 : setTimeout(done, ms));
    globalThis.setTimeout = short as typeof setTimeout;
    try {
      await run(page);
    } finally {
      globalThis.setTimeout = setTimeout;
    }
  });

for (const place of places) {
  for (const [what, kind, title] of titles)
    test(
      `${place.name}: ${what} keeps its list, also after a restart`,
      inPage(async (page) => {
        const simkl = madeUpSimkl(structuredClone(title));
        const id = title.ids.simkl;
        let harbor = startHarbor(page, simkl);
        await show(place, harbor, kind);
        await harbor.press("Add to Simkl");
        assert.equal(harbor.text(), `${place.label}Plan to Watch`);
        const next = kind.type === "movie" ? "Completed" : "Watching";
        await harbor.press("Plan to Watch");
        await harbor.press(next);
        assert.equal(simkl.statusOf(id), next.toLowerCase());
        await show(place, harbor, kind);
        assert.equal(harbor.text(), `${place.label}${next}`);
        harbor = startHarbor(page, simkl);
        await show(place, harbor, kind);
        assert.equal(harbor.text(), `${place.label}${next}`);
      }),
    );

  test(
    `${place.name}: without an answer from Simkl it does not offer to add the title`,
    inPage(async (page) => {
      const simkl = watched("watching");
      simkl.refuse((path) => (path.startsWith("/sync/all-items") ? 403 : undefined));
      const harbor = startHarbor(page, simkl);
      await show(place, harbor, KIND);
      assert.equal(harbor.text(), "Couldn't reach Simkl");
      await harbor.press("Couldn't reach Simkl");
      assert.equal(harbor.text(), "Couldn't reach Simkl", "still no answer");
      assert.equal(simkl.statusOf("tt100"), "watching", "a click changes nothing there");
      simkl.refuse(() => undefined);
      await harbor.press("Couldn't reach Simkl");
      assert.equal(harbor.text(), `${place.label}Watching`);
    }),
  );

  test(
    `${place.name}: it stays there while Simkl is asked again`,
    inPage(async (page) => {
      const simkl = watched("watching");
      simkl.refuse((path) => (path.startsWith("/sync/all-items") ? 503 : undefined));
      const harbor = startHarbor(page, simkl);
      await show(place, harbor, KIND);
      simkl.refuse(() => undefined);
      let arrive = () => {};
      simkl.hold(() => new Promise((done) => (arrive = done)));
      await harbor.press("Couldn't reach Simkl");
      assert.equal(harbor.text(), "Couldn't reach Simkl");
      simkl.hold(undefined);
      arrive();
      await harbor.settle();
      assert.equal(harbor.text(), `${place.label}Watching`);
    }),
  );

  test(
    `${place.name}: it says so when the sign-in of Simkl is over`,
    inPage(async (page) => {
      const simkl = watched("watching");
      simkl.refuse(() => 401);
      const harbor = startHarbor(page, simkl);
      await show(place, harbor, KIND);
      assert.equal(harbor.text(), "Simkl sign-in expired, reconnect it");
    }),
  );

  test(
    `${place.name}: a title that Simkl does not know is not shown as added`,
    inPage(async (page) => {
      const simkl = watched();
      const harbor = startHarbor(page, simkl);
      await show(place, harbor, { harborId: "tt999", type: "series" });
      await harbor.press("Add to Simkl");
      assert.match(harbor.text() + harbor.toasts.join(), /Could not find this title on Simkl/);
      assert.match(harbor.text()!, /Add to Simkl/);
    }),
  );

  test(
    `${place.name}: a refused change says so and leaves the list as it is`,
    inPage(async (page) => {
      const simkl = watched("watching");
      const harbor = startHarbor(page, simkl);
      await show(place, harbor, KIND);
      simkl.refuse((path) => (path === "/sync/add-to-list" ? 500 : undefined));
      await harbor.press("Watching");
      await harbor.press("On Hold");
      assert.match(harbor.text() + harbor.toasts.join(), /Simkl error \(HTTP 500\)/);
      assert.ok(harbor.text()!.startsWith(`${place.label}Watching`));
    }),
  );

  test(
    `${place.name}: a slow answer shows the new list meanwhile, and a second click waits`,
    inPage(async (page) => {
      const simkl = watched("watching");
      const harbor = startHarbor(page, simkl);
      await show(place, harbor, KIND);
      let arrive = () => {};
      simkl.hold((path) =>
        path === "/sync/add-to-list" ? new Promise((done) => (arrive = done)) : undefined,
      );
      await harbor.press("Watching");
      await harbor.press("On Hold");
      assert.ok(harbor.text()!.startsWith(`${place.label}On Hold`));
      closed = 0;
      if (place.name === "the menu") {
        await harbor.press("Dropped");
        await harbor.press("Remove from list");
        assert.equal(closed, 0, "the menu does not close as if that had been done");
      }
      arrive();
      await harbor.settle();
      assert.equal(closed, place.name === "the menu" ? 1 : 0);
      assert.equal(simkl.requests.filter((path) => path === "/sync/add-to-list").length, 1);
      assert.equal(simkl.statusOf("tt100"), "hold");
    }),
  );

  test(
    `${place.name}: an answer that comes after the page is closed still counts`,
    inPage(async (page) => {
      const simkl = watched();
      const harbor = startHarbor(page, simkl);
      await show(place, harbor, KIND);
      let arrive = () => {};
      simkl.hold((path) =>
        path === "/sync/add-to-list" ? new Promise((done) => (arrive = done)) : undefined,
      );
      await harbor.press("Add to Simkl");
      await harbor.close();
      arrive();
      await harbor.settle();
      await show(place, harbor, KIND);
      assert.equal(harbor.text(), `${place.label}Plan to Watch`);
    }),
  );
}

test(
  "the list can be changed again at once, while Simkl sends the whole library",
  inPage(async (page) => {
    const simkl = watched();
    const harbor = startHarbor(page, simkl);
    await show(places[0], harbor, KIND);
    // Harbor asks for the library again once it has forgotten when Simkl last changed.
    harbor.load("src/lib/simkl/activities/gate.ts").resetActivitiesGate();
    simkl.hold((path) => (path.startsWith("/sync/all-items") ? new Promise(() => {}) : undefined));
    await harbor.press("Add to Simkl");
    await harbor.press("Plan to Watch");
    await harbor.press("Watching");
    assert.equal(simkl.statusOf("tt100"), "watching");
    assert.equal(harbor.text(), "Watching");
  }),
);

test(
  "a list that is known stays on the page when Simkl stops answering",
  inPage(async (page) => {
    const simkl = watched("watching");
    const harbor = startHarbor(page, simkl);
    await show(places[0], harbor, KIND);
    harbor.load("src/lib/simkl/activities/gate.ts").resetActivitiesGate();
    simkl.refuse((path) => (path.startsWith("/sync/all-items") ? 503 : undefined));
    await harbor.press("Watching");
    await harbor.press("Dropped");
    assert.equal(harbor.text(), "Dropped");
  }),
);

test(
  "a title that was removed can be added again",
  inPage(async (page) => {
    const simkl = watched("watching");
    const harbor = startHarbor(page, simkl);
    await show(places[0], harbor, KIND);
    await harbor.press("Watching");
    await harbor.press("Remove from list");
    assert.equal(simkl.statusOf("tt100"), undefined);
    assert.equal(harbor.text(), "Add to Simkl");
    await show(places[0], harbor, KIND);
    assert.equal(harbor.text(), "Add to Simkl");
  }),
);
