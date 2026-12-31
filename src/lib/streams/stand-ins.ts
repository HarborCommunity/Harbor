import type { Stream } from "./types";

/** What a title brings by its own ids, then what only its looked-up IMDb id brought, unless that id is unsure. */
export function ownStreamsFirst<T extends Pick<Stream, "imdbByTitle">>(
  streams: readonly T[],
  unsure = false,
): T[] {
  const own = streams.filter((s) => !s.imdbByTitle);
  return unsure ? own : [...own, ...streams.filter((s) => s.imdbByTitle)];
}

/** For what nobody chooses: a title's own streams, or without any what its looked-up IMDb id brought. */
export function ownStreamsOrStandIns<T extends Pick<Stream, "imdbByTitle">>(
  streams: readonly T[],
  unsure = false,
): T[] {
  const own = streams.filter((s) => !s.imdbByTitle);
  return own.length > 0 || unsure ? own : [...streams];
}
