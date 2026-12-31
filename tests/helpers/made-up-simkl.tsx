import assert from "node:assert/strict";
import * as React from "react";
import { evaluateModule, type DomPage } from "./module-dom";

type Ids = Record<string, string | number>;
export type Title = { type: "movie" | "show" | "anime"; ids: Ids; status?: string };
type Body = Record<string, { to?: string; ids: Ids }[]>;

class SimklApiError extends Error {
  status: number;
  constructor(status: number) {
    super(`Simkl HTTP ${status}`);
    this.status = status;
  }
}

/**
 * A Simkl that answers as its documentation says (api.simkl.org, /sync/add-to-list and
 * /sync/all-items): what it cannot place comes back in `not_found` with a normal answer, and it
 * may put a title on another list than the one asked for.
 */
export function madeUpSimkl(...titles: Title[]) {
  let revision = 1;
  const requests: string[] = [];
  let refuse: (path: string) => number | undefined = () => undefined;
  let hold: ((path: string) => Promise<void> | undefined) | undefined;
  const find = (ids: Ids) =>
    titles.find((title) =>
      Object.entries(ids).some(([key, id]) => `${title.ids[key]}` === `${id}`),
    );
  const list = (type: Title["type"], node: string) =>
    titles
      .filter((title) => title.type === type && title.status)
      .map((title) => ({ status: title.status, [node]: { title: "Made up", ids: title.ids } }));
  const answer = (path: string, body: Body) => {
    if (path === "/sync/activities") return { all: `revision ${revision}` };
    if (path.startsWith("/sync/all-items"))
      return {
        movies: list("movie", "movie"),
        shows: list("show", "show"),
        anime: list("anime", "show"),
      };
    const added: Record<string, unknown[]> = { movies: [], shows: [] };
    const not_found: Record<string, unknown[]> = { movies: [], shows: [] };
    for (const bucket of ["movies", "shows"])
      for (const item of body[bucket] ?? []) {
        const title = find(item.ids);
        if (!title) {
          not_found[bucket].push(item);
          continue;
        }
        title.status = path === "/sync/add-to-list" ? item.to : undefined;
        added[bucket].push({ to: title.status, ids: item.ids });
      }
    revision++;
    return { added, not_found };
  };
  return {
    requests,
    statusOf: (id: string | number) =>
      titles.find((title) => Object.values(title.ids).includes(id))!.status,
    /** The HTTP status that a request is refused with. */
    refuse: (rule: typeof refuse) => void (refuse = rule),
    /** What an answer waits for. */
    hold: (rule: typeof hold) => void (hold = rule),
    request: async (path: string, options: { body?: Body } = {}) => {
      requests.push(path.split("?")[0]);
      const refused = refuse(path);
      if (refused) throw new SimklApiError(refused);
      const result = answer(path, options.body ?? {});
      await hold?.(path);
      return result;
    },
  };
}

export type MadeUpSimkl = ReturnType<typeof madeUpSimkl>;

const REAL = [
  "src/lib/simkl/ids.ts",
  "src/lib/simkl/list-status.ts",
  "src/views/detail/use-simkl-entry.ts",
  "src/lib/simkl/activities/gate.ts",
  "src/lib/tracker-status-events.ts",
  "src/lib/tracker-removal.ts",
  "src/views/detail/add-to-simkl-button.tsx",
  "src/views/detail/overflow-sync-items.tsx",
];

/** Harbor, just started: its real Simkl files with nothing in memory. */
export function startHarbor(page: DomPage, simkl: MadeUpSimkl) {
  const toasts: string[] = [];
  const session = { username: "made-up" };
  const t = (key: string, vars: Record<string, unknown> = {}) =>
    key.replace(/\{(\w+)\}/g, (_all, name) => String(vars[name]));
  const empty = new Proxy({} as Record<string, unknown>, {
    get: (_all, name) => (name === "__esModule" ? undefined : () => null),
  });
  const children = ({ children }: { children: React.ReactNode }) => <>{children}</>;
  const mocks: Record<string, unknown> = {
    "@/lib/i18n": { useT: () => t },
    "@/lib/active-profile-id": { activeProfileId: () => "made-up" },
    "@/lib/yield-to-browser": { yieldToBrowser: async () => {} },
    "@/lib/simkl/provider": { useSimkl: () => ({ isConnected: true }) },
    "@/lib/anilist/provider": { useAnilist: () => ({ isConnected: false }) },
    "@/lib/mal/provider": { useMal: () => ({ isConnected: false }) },
    "@/lib/settings": { useSettings: () => ({ settings: {} }) },
    "lib/dialog": { confirmDialog: async () => true },
    "@/components/lists/list-toast": { emitListToast: (text: string) => toasts.push(text) },
    "@/components/hover-tooltip": { HoverTooltip: children },
    "@/components/anchored-menu": {
      AnchoredMenu: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
        open ? children : null,
    },
    "@/lib/providers/anime-mapping": {
      kitsuToMal: async (id: number) => id + 1000,
      anilistToMal: async () => null,
      anidbToMal: async () => null,
    },
    "simkl/client": { SimklApiError, simklRequest: simkl.request },
    "simkl/session": { getSession: () => session, subscribeSession: () => () => {} },
  };
  const loaded = new Map<string, Record<string, any>>();
  const load = (file: string): Record<string, any> => {
    const known = loaded.get(file);
    if (known) return known;
    const imports = new Proxy({} as Record<string, unknown>, {
      has: () => true,
      get: (_all, id: string) => {
        if (id in mocks) return mocks[id];
        const folder = file.split("/").slice(1, -1);
        const parts = id.startsWith("@/") ? [] : folder;
        for (const part of id.replace(/^@\//, "").split("/"))
          if (part === "..") parts.pop();
          else if (part !== ".") parts.push(part);
        const path = parts.join("/");
        const mock = Object.keys(mocks).find((name) => path.endsWith(name));
        if (mock) return mocks[mock];
        const real = REAL.find((name) => name.replace(/\.tsx?$/, "") === `src/${path}`);
        return real ? load(real) : empty;
      },
    });
    const module = evaluateModule(file, imports);
    loaded.set(file, module);
    return module;
  };
  let opened = 0;
  const settle = () => page.act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)));
  const buttons = () => [...page.document.querySelectorAll<HTMLButtonElement>("button")];
  return {
    load,
    toasts,
    settle,
    /** Opened anew each time, as a page or a menu is. */
    open: async (element: React.ReactElement) => {
      await page.render(<React.Fragment key={++opened}>{element}</React.Fragment>);
      await settle();
    },
    close: () => page.render(<p />),
    text: () => page.document.querySelector("#root")!.textContent,
    press: async (label: string) => {
      const found = buttons().find((button) => button.textContent!.includes(label));
      assert.ok(found, `no button "${label}" in "${page.document.body.textContent}"`);
      await page.act(() => found.click());
      await settle();
    },
  };
}
