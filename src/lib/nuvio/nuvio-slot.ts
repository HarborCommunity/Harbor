import { syncDurableStore } from "@/lib/durable-store";
import { getNuvioAccountId } from "./nuvio-client";
import { writeCachedNuvioAddons } from "./nuvio-sync";

const ACCOUNT_ID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gi;

/**
 * Removes what this PC keeps for one profile slot of the account that is signed in. A new profile
 * takes the first free slot, so whatever stayed there would be the next person's.
 */
export function clearNuvioSlot(slot: number): void {
  // "….nuvio-2", "….nuvio-2.bucket.7", "….nuvio.slot.2", "harbor.nuvio.kid.2"
  const ofSlot = new RegExp(`[.:]nuvio(?:-${slot}(?:[.:]|$)|\\.(?:.*\\.)?${slot}$)`);
  const account = getNuvioAccountId();
  writeCachedNuvioAddons(slot, []);
  try {
    const gone: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !ofSlot.test(key)) continue;
      if ((key.match(ACCOUNT_ID) ?? []).every((id) => id === account)) gone.push(key);
    }
    for (const key of gone) {
      localStorage.removeItem(key);
      // As another window would hear it, for those that keep a copy in memory.
      window.dispatchEvent(new StorageEvent("storage", { key }));
    }
    syncDurableStore();
  } catch {
    /* Storage that cannot be read has nothing to give to the next profile either. */
  }
}
