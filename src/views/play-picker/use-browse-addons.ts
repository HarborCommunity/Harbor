import { activeProfileIsPrimary } from "@/lib/active-profile-id";
import { useParental } from "@/lib/parental";
import { useActiveKid } from "@/lib/profiles";
import { getSecondaryPrivileges } from "@/lib/profiles/privileges";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";

/** Opens the addons, or null for a person who may not go there. */
export function useBrowseAddons(): (() => void) | null {
  const { setView } = useView();
  const { locked, hiddenTabs } = useParental();
  const kid = useActiveKid();
  if (kid || (locked && hiddenTabs.addons)) return null;
  return () => setView("addons");
}

/** Opens the Nuvio sign-in in the settings, or null for a person who may not go there. */
export function useNuvioSignIn(): (() => void) | null {
  const { openSettings } = useView();
  const { locked } = useParental();
  const kid = useActiveKid();
  const { settings } = useSettings();
  // The tab opens for another profile than the first only with this right.
  const mayOpen =
    activeProfileIsPrimary() || getSecondaryPrivileges(settings, true).canViewProviderAccount;
  if (kid || locked || !mayOpen) return null;
  return () => openSettings("account", "nuvio");
}
