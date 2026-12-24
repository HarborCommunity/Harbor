import { recentFailures } from "../../src/lib/recent-failures.ts";
import { lruGet, lruSet } from "../../src/lib/cache.ts";

export type Reply = unknown;

/** What a service sends for `status` with no useful body. */
export const down = (status = 503) => new Response("", { status });
export const json = (body: unknown) => Response.json(body);

/**
 * A service that gives the listed replies in order and then keeps giving the last one. An `Error`
 * is thrown (no connection), a function is called with the address.
 */
export function flaky(...replies: Reply[]) {
  const asked: string[] = [];
  const fetch = async (url: unknown): Promise<any> => {
    const reply = replies[Math.min(asked.length, replies.length - 1)];
    asked.push(String(url));
    const value = typeof reply === "function" ? await reply(String(url)) : reply;
    if (value instanceof Error) throw value;
    return value instanceof Response ? value.clone() : value;
  };
  return { fetch, asked };
}

/** The small modules most caches are built from, as they are. */
export const cacheParts = {
  "@/lib/cache": { lruGet, lruSet },
  "@/lib/recent-failures": { recentFailures },
  "@/lib/maintenance": { registerEvictable: () => {} },
  "@/lib/memory-profiler": { registerCache: () => {} },
};

/** More than the minute a failure counts for. */
export const LATER = 61_000;
