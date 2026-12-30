import { remoteHoverSelector } from "../src/lib/remote/hover-styles.ts";

// Tailwind generates a separate trackpad branch for its media-gated utilities.
// Extend ordinary Harbor selectors in place, including CSS in lazy chunks.
export const remoteHoverStyles = {
  postcssPlugin: "harbor-remote-hover",
  Once(root) {
    const file = root.source?.input.file?.replaceAll("\\", "/");
    if (!file?.includes("/src/") || file.includes("/node_modules/")) return;
    root.walkRules((rule) => {
      if (!rule.selector.includes(":hover")) return;
      for (let parent = rule.parent; parent; parent = parent.parent) {
        if (parent.name === "media" && /\(hover:\s*hover\)/.test(parent.params)) return;
      }
      rule.selector = remoteHoverSelector(rule.selector);
    });
  },
};
