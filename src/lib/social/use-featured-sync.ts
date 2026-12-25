import { useEffect } from "react";
import { subscribeAuthor } from "@/lib/theme-auth";
import { subscribeLists } from "@/lib/custom-lists";
import {
  changeFeaturedLists,
  normalizeListName,
  readLocalLists,
  type FeaturedItem,
} from "./featured-lists";

const MIGRATED_KEY = "harbor.featured.postermigrated.v1";

function sig(items: FeaturedItem[]): string {
  return items.map((i) => `${i.id}\u0000${i.name}`).join("|");
}

/** Sends all lists once more, and with that gives them their default posters. */
async function migrate(): Promise<void> {
  try {
    if (localStorage.getItem(MIGRATED_KEY)) return;
    const sent = await changeFeaturedLists((served) => (served.length ? [...served] : served));
    if (sent) localStorage.setItem(MIGRATED_KEY, "1");
  } catch {
    /* ignore */
  }
}

async function resync(): Promise<void> {
  try {
    await changeFeaturedLists((served) => {
      const localByName = new Map(readLocalLists().map((l) => [normalizeListName(l.name), l]));
      let changed = false;
      const next = served.map((f) => {
        const local = localByName.get(normalizeListName(f.name));
        if (!local || (sig(f.items) === sig(local.items) && f.description === local.description))
          return f;
        changed = true;
        return { ...f, description: local.description, items: local.items };
      });
      return changed ? next : served;
    });
  } catch {
    /* ignore */
  }
}

export function useFeaturedListsSync(): void {
  useEffect(() => {
    void migrate();
    return subscribeAuthor(() => void migrate());
  }, []);

  useEffect(() => {
    let timer: number | undefined;
    const off = subscribeLists(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void resync(), 1500);
    });
    return () => {
      window.clearTimeout(timer);
      off();
    };
  }, []);
}
