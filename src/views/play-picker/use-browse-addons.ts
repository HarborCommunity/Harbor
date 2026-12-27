import { useParental } from "@/lib/parental";
import { useActiveKid } from "@/lib/profiles";
import { useView } from "@/lib/view";

/** Opens the addons, or null for a person who may not go there. */
export function useBrowseAddons(): (() => void) | null {
  const { setView } = useView();
  const { locked, hiddenTabs } = useParental();
  const kid = useActiveKid();
  if (kid || (locked && hiddenTabs.addons)) return null;
  return () => setView("addons");
}
