// Work on parsed selectors only. Escaped class names, strings and scrollbar
// pseudo-elements can also contain the literal text ":hover".
const tokens =
  /\\.|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|::[\w-]+:hover|:hover(?![\w-])/gi;

export function remoteHoverSelector(selector: string) {
  if (!selector.includes(":hover") || selector.includes("[data-remote-hover]")) return selector;
  return selector.replace(tokens, (token) =>
    token.toLowerCase() === ":hover" ? ":is(:hover,[data-remote-hover])" : token,
  );
}

// Theme and custom card styles arrive after the Vite CSS pipeline. Update
// these sheets once on installation, preserving the original cascade.
export function installHoverStyles(element: HTMLStyleElement, css: string) {
  element.textContent = css;
  function visit(rules: CSSRuleList) {
    for (const rule of rules) {
      if ("selectorText" in rule && typeof rule.selectorText === "string") {
        const selector = remoteHoverSelector(rule.selectorText);
        if (selector !== rule.selectorText) rule.selectorText = selector;
      }
      if ("cssRules" in rule) visit((rule as CSSGroupingRule).cssRules);
    }
  }
  if (css.includes(":hover") && element.sheet) visit(element.sheet.cssRules);
}
