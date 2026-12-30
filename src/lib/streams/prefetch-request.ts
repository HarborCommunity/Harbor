type Entry<T> = {
  controller: AbortController;
  promise: Promise<T>;
  users: number;
  prefetch: boolean;
  expires: number;
  settled: boolean;
  value?: T;
  /** What each of those who wait for the answer can use. */
  usable: Array<(value: T) => boolean>;
};

const entries = new Map<string, Entry<unknown>>();
const TTL_MS = 90_000;
// Enough for a title that many addons are asked for early under two ids.
const MAX_ENTRIES = 64;

/** The reason to cancel with when nobody will take the answer over: the request then stops at once. */
export const NOT_NEEDED = new DOMException("Not needed any more", "AbortError");

export function clearPrefetchedRequests(): void {
  for (const entry of entries.values()) entry.controller.abort();
  entries.clear();
}

/** Only background answers are retained; foreground requests can adopt in-flight work. */
export async function prefetchRequest<T>(
  key: string,
  signal: AbortSignal,
  prefetch: boolean,
  load: (signal: AbortSignal) => Promise<T>,
  usable: (value: T) => boolean,
): Promise<T> {
  signal.throwIfAborted();
  let entry = entries.get(key) as Entry<T> | undefined;
  if (
    entry &&
    (entry.controller.signal.aborted ||
      (entry.settled && (entry.expires <= Date.now() || (prefetch && !usable(entry.value as T)))))
  ) {
    entries.delete(key);
    entry = undefined;
  }
  if (!entry) {
    const controller = new AbortController();
    entry = {
      controller,
      users: 0,
      prefetch,
      expires: 0,
      settled: false,
      usable: [],
      promise: null!,
    };
    const current = entry;
    entries.set(key, current as Entry<unknown>);
    current.promise = Promise.resolve()
      .then(() => {
        controller.signal.throwIfAborted();
        return load(controller.signal);
      })
      .then(
        (value) => {
          current.settled = true;
          current.value = value;
          current.expires = Date.now() + TTL_MS;
          const wanted = current.usable.some((fits) => fits(value));
          if (!current.prefetch || controller.signal.aborted || !wanted) {
            if (entries.get(key) === current) entries.delete(key);
          }
          return value;
        },
        (error: unknown) => {
          if (entries.get(key) === current) entries.delete(key);
          throw error;
        },
      );
    // Bound completed prefetch entries even when no foreground picker consumes them.
    for (const [oldKey, old] of entries) {
      if (old.settled && (old.expires <= Date.now() || entries.size > MAX_ENTRIES))
        entries.delete(oldKey);
    }
  }
  const current = entry;
  current.users++;
  if (!current.settled) current.usable.push(usable);
  let onAbort: () => void = () => {};
  try {
    return await Promise.race([
      current.promise,
      new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", onAbort);
    current.users--;
    if (!prefetch && current.settled && entries.get(key) === current) entries.delete(key);
    if (!current.settled && current.users === 0) {
      const stop = () => {
        if (!current.settled && current.users === 0) {
          current.controller.abort();
          if (entries.get(key) === current) entries.delete(key);
        }
      };
      // Allow the next picker to adopt a request during player teardown.
      if (signal.reason === NOT_NEEDED) stop();
      else setTimeout(stop, 1000);
    }
  }
}
