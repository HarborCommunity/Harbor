import { compareTitles } from "../../src/lib/compare-titles.ts";
import { readFileSync } from "node:fs";
import { evaluateModule, quietImports } from "./module-dom.ts";

const imports = quietImports({ "@/lib/compare-titles": { compareTitles } });
const bigPicture = "src/views/big-picture/bp-library.tsx";
export const { sortOwned } = evaluateModule(
  bigPicture,
  imports,
  readFileSync(bigPicture, "utf8") + "\nexport { sortOwned };",
);
export const { sortedGroups } = evaluateModule("src/views/library/shared.tsx", imports);
export const { sortGroups } = evaluateModule("src/views/library/local-tab/toolbar.tsx", imports);

const curated = "src/views/curated-list/list-grid.tsx";
export const { sortItems } = evaluateModule(
  curated,
  imports,
  readFileSync(curated, "utf8") + "\nexport { sortItems };",
);
