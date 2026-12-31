import { IMG } from "@/lib/providers/tmdb/tmdb-client";
import { imageLangRanker } from "@/lib/providers/tmdb/tmdb-image-lang";
import type { PosterEntry } from "@/lib/providers/tmdb/tmdb-images";
import type { t } from "@/lib/i18n";

export type PosterChoice = {
  url: string;
  number: number;
  language: string;
  label: string;
  resolution?: string;
};

// Count sparse ratings as if there were five more unrated votes. A single 10
// should not outrank a well-reviewed poster with hundreds of votes.
function score(entry: PosterEntry) {
  const votes = entry.vote_count ?? 1;
  return ((entry.vote_average ?? 0) * votes) / (votes + 5);
}

function languageOf(entry?: PosterEntry) {
  if (entry?.iso_639_1 === null) return "no-text";
  return entry?.iso_639_1?.toLowerCase() || "unknown";
}

export function posterChoices(
  entries: PosterEntry[],
  originalLanguage: string | undefined,
  current: string | undefined,
  defaults: (string | undefined)[],
  failed: Set<string>,
  locale: string,
  translate: typeof t,
) {
  const rank = imageLangRanker(originalLanguage);
  const sorted = entries
    .filter((p) => p.file_path)
    .sort(
      (a, b) =>
        rank(b.iso_639_1) - rank(a.iso_639_1) ||
        languageOf(a).localeCompare(languageOf(b)) ||
        score(b) - score(a),
    );
  const byUrl = new Map<string, PosterEntry | undefined>();
  if (current) byUrl.set(current, undefined);
  for (const entry of sorted) {
    const url = IMG + "/w342" + entry.file_path;
    if (!byUrl.get(url)) byUrl.set(url, entry);
  }
  for (const url of defaults) if (url && !byUrl.has(url)) byUrl.set(url, undefined);
  for (const url of failed) byUrl.delete(url);

  const buckets = new Map<string, PosterChoice[]>();
  const all: PosterChoice[] = [];
  const preferred: PosterChoice[] = [];
  let hasPreferredAlternative = false;
  for (const [url, entry] of byUrl) {
    const id = languageOf(entry);
    const choice: PosterChoice = {
      url,
      number: all.length + 1,
      language: "",
      label: "",
      resolution: entry?.width && entry.height ? entry.width + " × " + entry.height : undefined,
    };
    all.push(choice);
    const matches = entry && rank(entry.iso_639_1) > 0;
    if (matches && url !== current) hasPreferredAlternative = true;
    if (url === current || defaults.includes(url) || matches) preferred.push(choice);
    const group = buckets.get(id) ?? [];
    group.push(choice);
    buckets.set(id, group);
  }

  const groups = [];
  const names =
    typeof Intl.DisplayNames === "function"
      ? new Intl.DisplayNames([locale], { type: "language" })
      : undefined;
  for (const [id, items] of buckets) {
    let language = id.toUpperCase();
    if (id === "no-text") language = translate("poster.noText");
    else if (id === "unknown") language = translate("poster.languageUnknown");
    else if (/^[a-z]{2,3}$/.test(id)) language = names?.of(id) ?? language;
    items.forEach((item, index) => {
      item.language = language;
      item.label = translate("poster.label", { language, index: index + 1, total: items.length });
    });
    groups.push({ id, language, items });
  }
  return { all, preferred: hasPreferredAlternative ? preferred : [], groups };
}
