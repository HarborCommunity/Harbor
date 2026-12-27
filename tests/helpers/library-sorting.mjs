import { readFileSync } from "node:fs";
import { evaluateModule, quietImports } from "./module-dom.ts";

const bigPicture = "src/views/big-picture/bp-library.tsx";
export const { sortOwned } = evaluateModule(
  bigPicture,
  quietImports({}),
  readFileSync(bigPicture, "utf8") + "\nexport { sortOwned };",
);
export const { sortedGroups } = evaluateModule("src/views/library/shared.tsx", quietImports({}));
export const { sortGroups } = evaluateModule(
  "src/views/library/local-tab/toolbar.tsx",
  quietImports({}),
);
