import { useEffect, useRef } from "react";
import { currentAuthor, subscribeAuthor } from "@/lib/theme-auth";
import { fetchMyRatings, upsertRating } from "./ratings-api";
import { getRating, mergeServerRatings, setRatingLocal } from "@/lib/ratings/store";
import type { MyRating } from "@/lib/ratings/types";

const PUSH_BUDGET = 45;
const PUSH_GAP_MS = 1100;

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

async function send(list: MyRating[], stopped: () => boolean): Promise<void> {
  const queue = list.slice(0, PUSH_BUDGET);
  for (const r of queue) {
    if (stopped()) return;
    try {
      const saved = await upsertRating({
        itemKey: r.itemKey,
        mediaType: r.mediaType,
        title: r.title,
        poster: r.poster,
        score: r.score,
        review: r.review,
        spoiler: r.spoiler,
      });
      if (getRating(r.itemKey)?.updatedAt === r.updatedAt) setRatingLocal(saved);
    } catch (e) {
      if ((e as { status?: number })?.status === 429) return;
    }
    await sleep(PUSH_GAP_MS);
  }
}

export function useRatingsSync(): void {
  const busy = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const handle = currentAuthor()?.handle;
      if (!handle || busy.current) return;
      busy.current = true;
      try {
        const server = await fetchMyRatings();
        if (cancelled) return;
        const { toSend } = mergeServerRatings(server);
        await send(toSend, () => cancelled);
      } catch {
        /* ignore */
      } finally {
        busy.current = false;
      }
    };
    void load();
    const off = subscribeAuthor(() => void load());
    return () => {
      cancelled = true;
      off();
    };
  }, []);
}
