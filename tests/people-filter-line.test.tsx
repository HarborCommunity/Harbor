import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";

const part = (name: string) => () => <div data-part={name} />;
const noop = () => {};

const PEOPLE = [1, 2, 3].map((rank) => ({ id: rank, name: `Person ${rank}`, rank, score: 100 }));

const { PeopleView } = evaluateModule("src/views/people.tsx", {
  "@/components/back-to-top": { BackToTop: part("back to top") },
  "@/lib/i18n": { useT: () => (text: string) => text },
  "@/lib/session-state": {
    useSessionState: (_key: string, first: unknown) => React.useState(first),
  },
  "@/lib/view": {
    useScrollMemory: noop,
    useView: () => ({ openPerson: noop, openMeta: noop, openSettings: noop, topKind: "people" }),
  },
  "@/lib/harbor-rank": { fetchRankManifest: async () => null },
  "@/lib/people-rankings": {
    isHarborExplanation: () => true,
    usePeopleRankings: () => ({ status: "ready", people: PEOPLE }),
  },
  "./people/born-today": { BornToday: part("born today") },
  "./people/people-source-switch": { PeopleSourceSwitch: part("tabs") },
  "./people/people-filter-bar": { PeopleFilterBar: part("filters") },
  "./people/people-rank-list": { PeopleRankList: part("list") },
  "./people/people-hero": { PeopleHero: part("picture") },
  "./people/people-tier-band": { PeopleJumpIndex: part("jumps"), presentBands: () => [] },
  "./people/how-harbor-rank-works": { HowHarborRankWorks: part("explanation") },
});

test("the filter line stays inside the list it filters, off the picture and the tabs", async () => {
  await withDomPage(async ({ document, render }) => {
    await render(<PeopleView init={null} />);
    const at = (name: string) => document.querySelector(`[data-part="${name}"]`);
    // A sticky line can stand anywhere inside its parent, and nowhere outside of it.
    const reach = at("filters")!.closest(".sticky")!.parentElement!;
    assert.ok(reach.contains(at("list")), "it follows the list");
    for (const name of ["picture", "tabs", "jumps", "born today"]) {
      assert.ok(at(name), `the page draws its ${name}`);
      assert.ok(!reach.contains(at(name)), `it can stand on the ${name}`);
    }
  });
});

test("the filter line has its own ground before the first scroll as well", async () => {
  await withDomPage(async ({ document, window, render, act }) => {
    await render(<PeopleView init={null} />);
    const page = document.querySelector("main")!;
    const ground = () => document.querySelector('[data-part="filters"]')!.parentElement!.className;
    const atRest = ground();
    page.scrollTop = 400;
    await act(() => void page.dispatchEvent(new window.Event("scroll")));
    assert.equal(atRest, ground(), "rows lie behind the line from the start, not only later");
  });
});
