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

for (const source of ["library", "simkl", "trakt"] as const)
  test(`an open calendar goes along to the next profile (${source})`, async () => {
    let profile = "anna";
    const month = async () => [{ id: profile }];
    const mocks = {
      "@/lib/calendar-core": {},
      "@/lib/i18n": { t: (text: string) => text },
      "@/lib/calendar-library": { fetchLibraryCalendar: month },
      "@/lib/calendar-sources": { fetchSimklCalendar: month, fetchTraktCalendar: month },
    };
    const page = { setTimeout: () => 0, clearTimeout: () => {} };
    const h = hookHarness("src/views/calendar/use-calendar-data.ts", "useCalendarData", mocks, {
      window: page,
    });
    const look = () => {
      h.render({ ...args, source, profileId: profile });
      const { items, loading } = h.render({ ...args, source, profileId: profile });
      return { ids: items.map((item: { id: string }) => item.id), loading };
    };
    try {
      look();
      await turns();
      assert.deepEqual(look(), { ids: ["anna"], loading: false });
      profile = "ben";
      assert.deepEqual(look(), { ids: [], loading: true });
      await turns();
      assert.deepEqual(look(), { ids: ["ben"], loading: false });
    } finally {
      h.unmount();
    }
  });
