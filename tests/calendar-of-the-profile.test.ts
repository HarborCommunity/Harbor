import assert from "node:assert/strict";
import test from "node:test";
import { hookHarness } from "./helpers/hook-harness.ts";
import { turns } from "./helpers/flaky-service.ts";

const settings = { tmdbKey: "", region: "SE", customCalendar: {} };
const args = {
  authKey: "one account for both",
  traktConnected: true,
  simklConnected: true,
  settings,
  year: 2026,
  month: 9,
  animeDub: false,
};

/** The open calendar page, asked for what stands on it as one profile with one source. */
function calendar(t: any) {
  let profile = "";
  const month = (source: string) => async () => [{ id: `${profile} ${source}` }];
  const mocks = {
    "@/lib/calendar-core": {},
    "@/lib/i18n": { t: (text: string) => text },
    "@/lib/calendar-library": { fetchLibraryCalendar: month("library") },
    "@/lib/calendar-sources": {
      fetchSimklCalendar: month("simkl"),
      fetchTraktCalendar: month("trakt"),
    },
  };
  const page = { setTimeout: () => 0, clearTimeout: () => {} };
  const h = hookHarness("src/views/calendar/use-calendar-data.ts", "useCalendarData", mocks, {
    window: page,
  });
  t.after(h.unmount);
  return (profileId: string, source: string) => {
    profile = profileId;
    h.render({ ...args, source, profileId });
    const { items, loading } = h.render({ ...args, source, profileId });
    return { ids: items.map((item: { id: string }) => item.id), loading };
  };
}

for (const source of ["library", "simkl", "trakt"])
  test(`an open calendar goes along to the next profile (${source})`, async (t) => {
    const look = calendar(t);
    look("anna", source);
    await turns();
    assert.deepEqual(look("anna", source), { ids: [`anna ${source}`], loading: false });
    assert.deepEqual(look("ben", source), { ids: [], loading: true });
    await turns();
    assert.deepEqual(look("ben", source), { ids: [`ben ${source}`], loading: false });
  });

test("a calendar with another source does not begin with the things of the last one", async (t) => {
  const look = calendar(t);
  look("anna", "simkl");
  await turns();
  assert.deepEqual(look("anna", "trakt"), { ids: [], loading: true });
  await turns();
  assert.deepEqual(look("anna", "trakt"), { ids: ["anna trakt"], loading: false });
});
