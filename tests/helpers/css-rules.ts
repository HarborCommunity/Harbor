export type CssRule = {
  selectors: string[];
  body: string;
  /** The condition of the @media block the rule stands in, "" outside of one. */
  media: string;
};

/** Reads plain style rules, also inside @media. Nested style rules are not supported. */
export function cssRules(text: string): CssRule[] {
  const plain = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const found: CssRule[] = [];
  let media = "";
  for (const match of plain.matchAll(/@media([^{}]+)\{|([^{}]+)\{([^{}]*)\}|\}/g)) {
    if (match[1] !== undefined) media = match[1].trim();
    else if (match[2] === undefined) media = "";
    else found.push({ selectors: selectorList(match[2]), body: match[3], media });
  }
  return found;
}

/** Splits at commas, but not at those inside :is(), :not() or :has(). */
function selectorList(text: string): string[] {
  const parts = [""];
  let depth = 0;
  for (const ch of text) {
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    if (ch === "," && depth === 0) parts.push("");
    else parts[parts.length - 1] += ch;
  }
  return parts.map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean);
}
