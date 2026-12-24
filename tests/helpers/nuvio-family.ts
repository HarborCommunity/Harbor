import { loadNuvioState, saveNuvioState } from "../../src/lib/nuvio/nuvio-client.ts";
import { inNuvio } from "./addon-accounts";

type Row = { content_id: string; season: number | null; episode: number | null };
type Mark = Row & { content_type: string; title: string; watched_at: number };
type Stop = Row & { position: number; duration: number; last_watched: number };
type Profile = {
  marks: Map<string, Mark>;
  stops: Map<string, Stop>;
  removed: Map<string, number>;
  pin: string | null;
};

const MINUTE = 60_000;
const DURATION = 100 * MINUTE;

/** "tt1" for a film, "tt5_s1e2" for an episode, as the server writes it. */
const nameOf = ({ content_id, season, episode }: Row) =>
  season == null ? content_id : `${content_id}_s${season}e${episode}`;

function rowOf(name: string): Row {
  const [, content_id, season, episode] = /^(.+?)(?:_s(\d+)e(\d+))?$/.exec(name)!;
  return {
    content_id,
    season: season ? Number(season) : null,
    episode: episode ? Number(episode) : null,
  };
}

/** The server leaves out a resume point that is older than what the profile did since. */
function takeStop(profile: Profile, stop: Stop): void {
  const name = nameOf(stop);
  const held = profile.stops.get(name);
  const mark = profile.marks.get(name);
  const finished = stop.duration > 0 && stop.position >= stop.duration * 0.9;
  if (held && stop.last_watched < held.last_watched) return;
  if (!held && (profile.removed.get(name) ?? 0) >= stop.last_watched) return;
  if (!finished && mark && mark.watched_at >= stop.last_watched) return;
  const smallStep =
    held &&
    Math.abs(held.position - stop.position) < 15_000 &&
    stop.last_watched < held.last_watched + 30_000;
  if (!smallStep) profile.stops.set(name, stop);
  if (finished && !(mark && mark.watched_at >= stop.last_watched)) {
    const { position: _, duration: __, last_watched: watched_at, ...row } = stop;
    profile.marks.set(name, { content_type: "movie", title: "", ...row, watched_at });
  }
}

const done = () => new Response(null, { status: 204 });
const refused = (message: string) => Response.json({ message }, { status: 400 });

/**
 * Two people with one Nuvio account, One at place 1 and Two at place 2. Its server takes, refuses
 * and deletes like the real one (github.com/NuvioMedia/self-host, database/migrations).
 */
export function nuvioFamily(pins: { one?: string; two?: string } = {}) {
  inNuvio([], []);
  const empty = (pin?: string): Profile => ({
    marks: new Map(),
    stops: new Map(),
    removed: new Map(),
    pin: pin ?? null,
  });
  const profiles: Record<number, Profile> = { 1: empty(pins.one), 2: empty(pins.two) };
  const names: Record<number, string> = { 1: "One", 2: "Two" };
  const people = () =>
    [1, 2].map((profile_index) => ({
      id: `id-${profile_index}`,
      profile_index,
      name: names[profile_index],
      avatar_color_hex: "#1E88E5",
      pin_enabled: profiles[profile_index].pin !== null,
    }));
  saveNuvioState({ ...loadNuvioState(), profiles: people() } as never);

  const asked: string[] = [];
  const family = {
    /** Every request so far, by the name of its command. */
    asked,
    /** Whether the server answers a request, counted from 1. */
    answers: (_request: number, _command: string) => true,
    names,
    pin: (place: number) => profiles[place].pin,
    tick(place: number, name: string, hoursAgo: number) {
      const watched_at = Date.now() - hoursAgo * 60 * MINUTE;
      const row = { ...rowOf(name), content_type: "movie", title: name, watched_at };
      profiles[place].marks.set(name, row);
    },
    stop(place: number, name: string, minute: number, hoursAgo: number) {
      const last_watched = Date.now() - hoursAgo * 60 * MINUTE;
      const row = { ...rowOf(name), position: minute * MINUTE, duration: DURATION, last_watched };
      profiles[place].stops.set(name, row);
    },
    remove(place: number, name: string, hoursAgo: number) {
      profiles[place].removed.set(name, Date.now() - hoursAgo * 60 * MINUTE);
    },
    /** What somebody finds in a profile: what is ticked, and the minute at which something stopped. */
    of(place: number) {
      const { marks, stops } = profiles[place];
      return {
        watched: [...marks.keys()].sort(),
        stopped: Object.fromEntries(
          [...stops].map(([name, { position }]) => [name, position / MINUTE] as const).sort(),
        ),
      };
    },
    lastWatched: (place: number, name: string) => profiles[place].stops.get(name)?.last_watched,
    tickedAt: (place: number, name: string) => profiles[place].marks.get(name)?.watched_at,
  };

  const others = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(String(input), "http://localhost");
    const command = pathname.split("/").at(-1)!;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    const place = Number(body.p_profile_id ?? searchParams.get("profile_id")?.slice("eq.".length));
    const profile = profiles[place];
    const rows = (of: Map<string, Row>) =>
      [...of].map(([progress_key, row]) => ({ ...row, progress_key, profile_id: place }));

    asked.push(command);
    if (!family.answers(asked.length, command)) return new Response("", { status: 503 });

    switch (command) {
      case "sync_pull_profiles":
        return Response.json(people());
      case "sync_push_profiles":
        for (const { profile_index, name } of body.p_profiles) names[profile_index] = name;
        return done();
      case "set_profile_pin":
      case "clear_profile_pin":
        if (profile.pin && body.p_current_pin !== profile.pin)
          return refused("Current PIN is required");
        profile.pin = body.p_pin ?? null;
        return done();
      case "verify_profile_pin":
        return Response.json([{ unlocked: body.p_pin === profile.pin, retry_after_seconds: 0 }]);
      case "sync_pull_watched_items":
        return Response.json(rows(profile.marks));
      case "sync_pull_watch_progress":
        return Response.json(rows(profile.stops));
      case "sync_push_watched_items":
        for (const mark of body.p_items) profile.marks.set(nameOf(mark), mark);
        return done();
      case "sync_push_watch_progress":
        for (const stop of body.p_entries) takeStop(profile, stop);
        return done();
      case "sync_delete_watched_items":
        for (const row of body.p_keys) profile.marks.delete(nameOf(row));
        return done();
      case "sync_delete_watch_progress":
        for (const name of body.p_keys)
          if (profile.stops.delete(name)) profile.removed.set(name, Date.now());
        return done();
      case "watched_items":
      case "watch_progress": {
        const table: Map<string, Row> =
          command === "watch_progress" ? profile.stops : profile.marks;
        if (init?.method === "POST") return refused('null value in column "user_id"');
        if (init?.method === "DELETE") {
          const is = (column: string) => searchParams.get(column)?.replace(/^(eq|is)\./, "");
          const season = is("season") === "null" ? null : Number(is("season"));
          const name = nameOf({
            content_id: is("content_id")!,
            season,
            episode: season === null ? null : Number(is("episode")),
          });
          if (table.delete(name) && table === profile.stops) profile.removed.set(name, Date.now());
          return done();
        }
        const all = rows(table);
        const range = all.length ? `0-${all.length - 1}/${all.length}` : "*/0";
        return Response.json(all, { headers: { "Content-Range": range } });
      }
    }
    return others(input, init);
  }) as typeof fetch;
  return family;
}
