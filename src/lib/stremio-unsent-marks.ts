import type { Meta } from "@/lib/cinemeta";
import type { LibraryItem } from "@/lib/stremio";
import { stremioProfileId } from "./active-profile-id";
import { setItemWithRecoveryDetailed } from "./storage-recovery";
import { stremioProfilesOf } from "./stremio-session";

const PREFIX = "harbor.manualwatched.unsent.v1.";

/** A title with marks that the Stremio account has not confirmed. */
export type UnsentMarks = {
  meta: Pick<Meta, "id" | "type" | "name" | "poster" | "background">;
  /** Its id in the account. */
  cid: string;
  /** When it was marked last. */
  at: number;
  /** As what a film was marked. The marks of episodes stand in their own store. */
  watched?: boolean;
  /** When Harbor itself changed the title in the account since, for example with a place in it. */
  own?: number;
  /** When another device changed it there last, and where that stands in the series. */
  elsewhere?: { at: number; season?: number; episode?: number };
};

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

const strikeOff = (key: string, id: string, at: number) => (): void => {
  const titles = read(key);
  // Marked once more since: that is still on its way.
  if (titles[id]?.at !== at) return;
  delete titles[id];
  write(key, titles);
};

/** The titles that wait for the account of whoever is there. What was marked last comes first. */
export const unsentMarks = (): UnsentMarks[] =>
  Object.values(read(storeKey())).sort((a, b) => b.at - a.at);

/** A title as it waits now for the account of whoever is there. */
export function unsentMarksOf(id: string) {
  const key = storeKey();
  const title = read(key)[id];
  if (!title) return null;
  return {
    ...title,
    /** Says that the account has its marks. */
    sent: strikeOff(key, id, title.at),
    /** What is known by now of a change on another device. */
    elsewhereNow: () => read(key)[id]?.elsewhere,
  };
}

export type WaitingTitle = NonNullable<ReturnType<typeof unsentMarksOf>>;

/**
 * Notes a title as soon as it is marked. The returned function says that the account has the marks.
 * Until then they are sent again, also after a restart.
 */
export function noteUnsent(meta: Meta, cid: string, watched?: boolean): () => void {
  const { id, type, name, poster, background } = meta;
  const key = storeKey();
  const titles = read(key);
  const at = Date.now();
  // What is known of changes in the account since the first mark still counts.
  titles[id] = { ...titles[id], meta: { id, type, name, poster, background }, cid, at, watched };
  write(key, titles);
  return strikeOff(key, id, at);
}

/** What waits for a title of this account, also when somebody else is there by now. */
function waitingFor(authKey: string, cid: string) {
  return stremioProfilesOf(authKey).flatMap((id) => {
    const key = PREFIX + id;
    const titles = read(key);
    const waiting = Object.values(titles).filter((title) => title.cid === cid);
    return waiting.length > 0 ? [{ key, titles, waiting }] : [];
  });
}

const timeOf = (item: LibraryItem) => new Date(item._mtime).getTime() || 0;

/** To be told of every title that is read from an account, and where that stands in the series. */
export function noteRecordRead(
  authKey: string,
  item: LibraryItem,
  place: { season: number; episode: number } | null,
): void {
  const at = timeOf(item);
  for (const { key, titles, waiting } of waitingFor(authKey, item._id)) {
    // Harbor's own change is no news.
    for (const title of waiting) if (at > (title.own ?? 0)) title.elsewhere = { at, ...place };
    write(key, titles);
  }
}

/** To be told of every title that Harbor has written to an account. */
export function noteRecordWritten(authKey: string, item: LibraryItem): void {
  for (const { key, titles, waiting } of waitingFor(authKey, item._id)) {
    for (const title of waiting) title.own = timeOf(item);
    write(key, titles);
  }
}

/** What was marked of a title does not count any more. */
export function dropUnsent(authKey: string, cid: string): void {
  for (const { key, titles, waiting } of waitingFor(authKey, cid)) {
    for (const { meta } of waiting) delete titles[meta.id];
    write(key, titles);
  }
}
