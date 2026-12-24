import { lruSet } from "./cache.ts";

/** How long a failed answer reads as "none for now" before the service is asked again. */
const FAILED_FOR_MS = 60_000;

/**
 * Remembers which keys could not be answered, apart from the cache that holds real answers. A
 * dead service is then asked once a minute for a key, and a hiccup does not last longer.
 */
export function recentFailures(max = 500) {
  const until = new Map<string, number>();
  return {
    has: (key: string): boolean => (until.get(key) ?? 0) > Date.now(),
    add: (key: string): void => lruSet(until, key, Date.now() + FAILED_FOR_MS, max),
    clear: (): void => until.clear(),
  };
}
