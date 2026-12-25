import { normalizeLang } from "./language";
import type { SubResult } from "./types";

/** One subtitle as one addon offers it, without its place in the reply ("OpenSubtitles V3 #2" or an id). */
export function subtitleRowKey(row: SubResult): string {
  const title = (row.title || "").replace(/ #\d+$/, "");
  return `${normalizeLang(row.lang)}|${row.url}|${title}|${row.format || ""}`;
}
