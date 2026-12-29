import { invoke } from "@tauri-apps/api/core";

let holders = 0;

function send(on: boolean): void {
  void invoke("power_inhibit", { on }).catch(() => {});
}

/** The computer stays awake until everybody who asked for it has let go. */
export function keepAwake(): () => void {
  holders += 1;
  if (holders === 1) send(true);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holders -= 1;
    if (holders === 0) send(false);
  };
}
