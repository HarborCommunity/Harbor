import { useEffect, useState } from "react";
import { subscribeInstalledAddons } from "@/lib/addon-store";
import type { AddonRow } from "@/lib/addons";
import { loadAnimeAddonRows } from "@/lib/addons-anime-filter";

/** The anime catalogs of the installed add-ons, the user's own ones too when nobody is signed in. */
export function useAnimeAddonRows(authKey: string | null): AddonRow[] {
  const [rows, setRows] = useState<AddonRow[]>([]);
  const [changes, setChanges] = useState(0);
  useEffect(() => subscribeInstalledAddons(() => setChanges((n) => n + 1)), []);
  useEffect(() => loadAnimeAddonRows(authKey, setRows), [authKey, changes]);
  return rows;
}
