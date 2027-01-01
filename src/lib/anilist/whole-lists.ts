type List = { entries: { media: unknown }[] };

/**
 * Without the entries that have lost their title. When a whole list is missing nobody knows what was in it:
 * that is no answer, and the copy that is kept here stays.
 */
export function wholeLists<T extends List>(lists: (T | null)[] | null | undefined): T[] {
  return (lists ?? []).map((list) => {
    if (!list?.entries) throw new Error("AniList left out a list");
    return { ...list, entries: list.entries.filter((entry) => entry?.media) };
  });
}
