const collator = new Intl.Collator(undefined, { sensitivity: "base" });

export function compareTitles(a: string | null | undefined, b: string | null | undefined): number {
  return collator.compare(a ?? "", b ?? "");
}
