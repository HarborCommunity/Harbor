import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule } from "./helpers/module-dom.ts";
import { LATER, flaky } from "./helpers/flaky-service.ts";

const film = { movies: [{ movie: { title: "Film", ids: { imdb: "tt1" } } }] };
const LISTS = [
  ["watchlist", "src/lib/simkl/watchlist.ts", "fetchWatchlist"],
  ["history", "src/lib/simkl/history.ts", "fetchWatchedHistory"],
] as const;

for (const [name, file, read] of LISTS) {
  const setUp = (t: any, ...answers: unknown[]) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
    const simkl = flaky(...answers);
    const state = { marker: "monday" };
    const module = evaluateModule(file, {
      "./activities/gate": { currentActivitiesAll: async () => state.marker },
      "./client": { simklRequest: simkl.fetch },
      "./ids": {},
      "./list-status": {},
      "./session": {},
      "@/lib/active-profile-id": {},
      "@/lib/tracker-resolve": {},
    });
    return { list: module[read] as () => Promise<unknown[]>, simkl, state };
  };

  test(`a Simkl ${name} that did not come is not an empty one until something changes`, async (t) => {
    const { list, simkl } = setUp(t, new Error("offline"), film);
    await assert.rejects(list());
    await assert.rejects(list());
    assert.equal(simkl.asked.length, 1, "not again at once");
    t.mock.timers.tick(LATER);
    assert.equal((await list()).length, 1);
    t.mock.timers.tick(LATER);
    await list();
    assert.equal(simkl.asked.length, 2, "nothing changed, so not again");
  });

  test(`the last Simkl ${name} stays when a new one does not come`, async (t) => {
    const { list, state } = setUp(t, film, new Error("offline"), { movies: [] });
    assert.equal((await list()).length, 1);
    state.marker = "tuesday";
    assert.equal((await list()).length, 1);
    t.mock.timers.tick(LATER);
    assert.equal((await list()).length, 0, "and the new one counts once it is there");
  });
}
