import type { Meta } from "@/lib/cinemeta";
import { stremioProfileId } from "./active-profile-id";
import { setItemWithRecoveryDetailed } from "./storage-recovery";

const PREFIX = "harbor.manualwatched.unsent.v1.";

/** A title, and its id in the Stremio account. The marks themselves stand in their own stores. */
export type UnsentMarks = {
  meta: Pick<Meta, "id" | "type" | "name" | "poster" | "background">;
  cid: string;
};

const latest = new Map<string, symbol>();

const storeKey = () => PREFIX + stremioProfileId();

function read(key: string): Record<string, UnsentMarks> {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function write(key: string, titles: Record<string, UnsentMarks>): void {
  if (Object.keys(titles).length > 0) setItemWithRecoveryDetailed(key, JSON.stringify(titles));
  else localStorage.removeItem(key);
}

/** The titles with marks that the account of whoever is there has not confirmed. */
export const unsentMarks = (): UnsentMarks[] => Object.values(read(storeKey()));

/**
 * Notes a title before its marks are sent. The returned function says that the account has them.
 * Until then they are sent again, also after a restart, as they are here by that time.
 */
export function noteUnsent(meta: Meta, cid: string): () => void {
  const { id, type, name, poster, background } = meta;
  const key = storeKey();
  const title = `${key} ${id}`;
  const turn = Symbol();
  latest.set(title, turn);
  write(key, { ...read(key), [id]: { meta: { id, type, name, poster, background }, cid } });
  return () => {
    // Marked once more since: that is still on its way.
    if (latest.get(title) !== turn) return;
    latest.delete(title);
    const titles = read(key);
    delete titles[id];
    write(key, titles);
  };
}
