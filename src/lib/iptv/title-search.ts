const IN_A_WORD = /[\p{L}\p{M}\p{N}]/u;
const ONLY_YEAR = /^[^\p{L}\p{N}]*[([]\d{4}[)\]]$/u;
const FITS = 6;

/**
 * How well a title fits, 0 is best: it is the query, begins with it as a word, begins with it,
 * has it as a word, has a word that begins with it, or only has its letters somewhere.
 */
function fit(title: string, query: string): number {
  const start = title.search(IN_A_WORD);
  let best = FITS - 1;
  for (let at = title.indexOf(query); at >= 0; at = title.indexOf(query, at + 1)) {
    const end = at + query.length;
    const begins = at <= start;
    if (!begins && IN_A_WORD.test(title.charAt(at - 1))) continue;
    const whole = !IN_A_WORD.test(title.charAt(end));
    if (begins && whole) {
      const rest = title.slice(end);
      if (!IN_A_WORD.test(rest) || ONLY_YEAR.test(rest)) return 0;
    }
    best = Math.min(best, (begins ? 1 : 3) + (whole ? 0 : 1));
  }
  return best;
}

/** The items whose title has the query, the best first. `titles` and `query` are normalized. */
export function searchTitles<T>(items: T[], titles: string[], query: string): T[] {
  if (!query) return items;
  // A playlist can have 100,000 titles, so they are dealt out and not sorted.
  const piles: T[][] = Array.from({ length: FITS }, () => []);
  items.forEach((item, i) => {
    if (titles[i].includes(query)) piles[fit(titles[i], query)].push(item);
  });
  return piles.flat();
}
