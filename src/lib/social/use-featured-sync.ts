import { useEffect, useRef } from "react";
import { currentAuthor, subscribeAuthor } from "@/lib/theme-auth";
import { subscribeLists } from "@/lib/custom-lists";
import {
  fetchFeaturedLists,
  readLocalLists,
  saveFeaturedLists,
  type FeaturedList,
  type PickableList,
} from "./featured-lists";
import { followedList, itemsSignature, linkEqualLists, linkSavedLists } from "./featured-links";

const MIGRATED_KEY = "harbor.featured.postermigrated.v1";

export function useFeaturedListsSync(): void {
  const served = useRef<FeaturedList[]>([]);
  const busy = useRef(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      const handle = currentAuthor()?.handle;
      if (!handle) {
        served.current = [];
        return;
      }
      fetchFeaturedLists(handle)
        .then((f) => {
          if (cancelled) return;
          served.current = f;
          linkEqualLists(f, readLocalLists());
          void migrate();
        })
        .catch(() => {});
    };
    load();
    const off = subscribeAuthor(load);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  useEffect(() => {
    return subscribeLists(() => {
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void resync(), 1500);
    });
  }, []);

  async function migrate(): Promise<void> {
    const list = served.current;
    if (!list.length || busy.current) return;
    try {
      if (localStorage.getItem(MIGRATED_KEY)) return;
    } catch {
      return;
    }
    busy.current = true;
    try {
      const saved = await saveFeaturedLists(list, true);
      served.current = saved.length ? saved : list;
      try {
        localStorage.setItem(MIGRATED_KEY, "1");
      } catch {
        /* ignore */
      }
    } catch {
      /* ignore */
    } finally {
      busy.current = false;
    }
  }

  async function resync(): Promise<void> {
    if (busy.current) return;
    const handle = currentAuthor()?.handle;
    if (!handle) return;
    busy.current = true;
    try {
      const current = await fetchFeaturedLists(handle);
      served.current = current;
      if (current.length === 0) return;
      const lists = readLocalLists();
      const published: PickableList[] = [];
      const next = current.map((f) => {
        const local = followedList(f, lists);
        if (
          !local ||
          (itemsSignature(f.items) === itemsSignature(local.items) &&
            f.description === local.description)
        )
          return f;
        published.push(local);
        return { ...f, description: local.description, items: local.items };
      });
      if (!published.length) return;
      const saved = await saveFeaturedLists(next, true);
      linkSavedLists(saved, published);
      if (saved.length) served.current = saved;
    } catch {
      /* ignore */
    } finally {
      busy.current = false;
    }
  }
}
