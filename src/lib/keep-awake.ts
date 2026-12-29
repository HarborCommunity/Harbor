import { invoke } from "@tauri-apps/api/core";

type Level = "off" | "system" | "display";

const holders = { system: 0, display: 0 };
let level: Level = "off";

function update(): void {
  const next: Level = holders.display > 0 ? "display" : holders.system > 0 ? "system" : "off";
  if (next === level) return;
  level = next;
  void invoke("power_inhibit", { on: next !== "off", display: next === "display" }).catch(() => {});
}

/**
 * The computer stays awake until everybody who asked for it has let go. The screen only stays on
 * for those who need it: a download does not.
 */
export function keepAwake(what: "system" | "display" = "display"): () => void {
  holders[what] += 1;
  update();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holders[what] -= 1;
    update();
  };
}
