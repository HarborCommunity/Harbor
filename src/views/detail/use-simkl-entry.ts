import { useEffect, useState } from "react";
import { SimklApiError } from "@/lib/simkl/client";
import { resolveSimklTarget } from "@/lib/simkl/ids";
import {
  clearSimklStatus,
  loadSimklStatusMap,
  setSimklStatus,
  statusForId,
  type WatchlistStatus,
} from "@/lib/simkl/list-status";
import { useSimkl } from "@/lib/simkl/provider";
import type { SimklTarget } from "@/lib/simkl/types";
import { notifyTrackerStatusChanged, useTrackerStatusVersion } from "@/lib/tracker-status-events";

type Translator = (key: string, vars?: Record<string, string | number>) => string;

export function simklErrorText(t: Translator, e: unknown): string {
  if (!(e instanceof SimklApiError)) return t("Couldn't reach Simkl");
  if (e.status === 401) return t("Simkl sign-in expired, reconnect it");
  if (e.status === 404) return t("Could not find this title on Simkl.");
  return t("Simkl error (HTTP {status})", { status: e.status });
}

/** Why the list could not be read. Only a sign-in that is over needs more than another try. */
export function simklReadErrorText(t: Translator, e: unknown): string {
  return simklErrorText(t, e instanceof SimklApiError && e.status === 401 ? e : null);
}

/** The list a title is on at Simkl, for the button of the title page and for its menu. */
export function useSimklEntry(harborId: string, type: "movie" | "series") {
  const { isConnected } = useSimkl();
  const trackerStatusVersion = useTrackerStatusVersion();
  const [target, setTarget] = useState<SimklTarget | null>(null);
  const [status, setStatus] = useState<WatchlistStatus | null>(null);
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setReady(false);
    setFailure(null);
  }, [harborId, isConnected, type]);

  useEffect(() => {
    if (!isConnected) {
      setTarget(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const found = await resolveSimklTarget(harborId, type);
      if (cancelled) return;
      setTarget(found);
      if (!found) return;
      const malKey = "ids" in found && found.ids.mal != null ? `mal:${found.ids.mal}` : null;
      try {
        const map = await loadSimklStatusMap();
        if (cancelled) return;
        setStatus(statusForId(map, harborId) ?? (malKey ? statusForId(map, malKey) : null));
        setReady(true);
        setFailure(null);
      } catch (error) {
        // A failed request is not proof that the title is on no list. "Add to Simkl" would move
        // what somebody is watching back to Plan to Watch.
        if (!cancelled) setFailure({ error });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [harborId, isConnected, type, attempt, trackerStatusVersion]);

  /**
   * Shows the new list at once and goes back to the one before when Simkl does not take it.
   * False: nothing was asked for, because the change before is still on its way.
   */
  const change = async (next: WatchlistStatus | null): Promise<boolean> => {
    if (!target || busy) return false;
    const before = status;
    setBusy(true);
    setStatus(next);
    try {
      if (next) setStatus(await setSimklStatus(target, next));
      else await clearSimklStatus(target);
      notifyTrackerStatusChanged();
      return true;
    } catch (error) {
      setStatus(before);
      throw error;
    } finally {
      setBusy(false);
    }
  };

  return {
    target: isConnected ? target : null,
    status,
    ready,
    /** Why the list is not known: it was never read, and the last try failed. */
    failure: ready ? null : failure,
    busy,
    retry: () => setAttempt((value) => value + 1),
    change,
  };
}
