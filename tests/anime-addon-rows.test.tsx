import assert from "node:assert/strict";
import test from "node:test";
import { evaluateModule, quietImports, withDomPage, type DomPage } from "./helpers/module-dom.ts";

type Catalog = { type: string; id: string; name: string };
type Addon = { catalogs: Catalog[] };

const addon = (...names: string[]): Addon => ({
  catalogs: names.map((name) => ({ type: "movie", id: name, name })),
});

/** A page with the anime rows of the add-ons that `installed` gives, read without an account. */
async function animePage(page: DomPage, installed: () => Promise<Addon[]>) {
  const { useAnimeAddonRows } = evaluateModule("src/views/anime/use-anime-addon-rows.ts", {
    "@/lib/addon-store": evaluateModule("src/lib/addon-store.ts", quietImports({})),
    "@/lib/addons-anime-filter": evaluateModule("src/lib/addons-anime-filter.ts", {
      "@/lib/addons": {
        gatherCatalogAddons: installed,
        contentCatalogs: ({ catalogs }: Addon) => catalogs,
        fetchCatalogRow: async (_: Addon, { id, name }: Catalog) => ({
          value: { key: id, name, metas: [] },
        }),
        dedupeAddonRows: (rows: unknown[], cap: number) => rows.slice(0, cap),
      },
      "@/lib/run-lanes": evaluateModule("src/lib/run-lanes.ts", {}),
      "@/views/anime/anime-rows": {
        isAnimeRow: ({ name }: { name: string }) => /anime/i.test(name),
      },
    }),
  });
  const Rows = () => (
    <ul>
      {useAnimeAddonRows(null).map((row: { key: string; name: string }) => (
        <li key={row.key}>{row.name}</li>
      ))}
    </ul>
  );
  await page.render(<Rows />);
  return {
    rows: () => [...page.document.querySelectorAll("li")].map((li) => li.textContent),
    say: (event: string) =>
      page.act(() => void page.window.dispatchEvent(new page.window.Event(event))),
  };
}

test("an anime row behind many other rows is shown, also without an account", async () => {
  await withDomPage(async (page) => {
    const films = Array.from({ length: 40 }, (_, i) => `Films ${i}`);
    const { rows } = await animePage(page, async () => [addon(...films, "Anime this season")]);
    assert.deepEqual(rows(), ["Anime this season"]);
  });
});

for (const event of ["harbor:addons-changed", "harbor:active-profile-changed"])
  test(`the anime rows of the add-ons are read again after ${event}`, async () => {
    await withDomPage(async (page) => {
      let installed = [addon("Anime of the first")];
      const { rows, say } = await animePage(page, async () => installed);
      assert.deepEqual(rows(), ["Anime of the first"]);
      installed = [addon("Anime of the second")];
      await say(event);
      assert.deepEqual(rows(), ["Anime of the second"]);
    });
  });

test("a late answer about the add-ons of before changes nothing", async () => {
  await withDomPage(async (page) => {
    const answers: Array<(addons: Addon[]) => void> = [];
    const { rows, say } = await animePage(
      page,
      () => new Promise((resolve) => void answers.push(resolve)),
    );
    await say("harbor:active-profile-changed");
    await page.act(() => answers[1]([addon("Anime of the second")]));
    await page.act(() => answers[0]([addon("Anime of the first")]));
    assert.deepEqual(rows(), ["Anime of the second"]);
  });
});
