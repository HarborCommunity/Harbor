import type { MetaFilter } from "@/lib/view";

/** Names the page of a filter. Its place and those of its rows are kept under it. */
export function filterKey(f: MetaFilter): string {
  if (f.kind === "year" || f.kind === "runtime") {
    return `filter:${f.kind}:${f.mediaType}:${f.value}`;
  }
  return `filter:${f.kind}:${f.mediaType}:${f.name}`;
}
