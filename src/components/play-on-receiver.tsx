import { useEffect, useEffectEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import type { Meta, MetaType } from "@/lib/cinemeta";
import { hostTrustStore, verifyPlayOnFrame, type HostTrustStore } from "@/lib/lan-trust-host";
import { deviceOptions } from "@/lib/devices/network";
import { useActiveProfileIsKid } from "@/lib/profiles";
import { queueAdd } from "@/lib/queue";
import { useSettings } from "@/lib/settings";
import type { PlayEpisode } from "@/lib/view";
import { isTauri } from "./play-on-lan";

type InboundQueue = {
  action: "queueMeta";
  metaId: string;
  metaType?: string;
  name?: string;
  poster?: string;
  season?: number;
  episode?: number;
};

const META_TYPES: MetaType[] = ["movie", "series", "channel", "tv", "anime", "other", "manga"];

/** The queueMeta command of a frame, only when a paired token or the phone remote key vouches for it. */
export async function readQueueCommand(
  raw: string,
  authed: boolean,
  store: HostTrustStore,
  controlAllowed: () => boolean,
): Promise<InboundQueue | null> {
  let parsed: { t?: string; command?: InboundQueue };
  try {
    parsed = JSON.parse(raw) as { t?: string; command?: InboundQueue };
  } catch {
    return null;
  }
  if (parsed?.t !== "cmd") return null;
  const command = parsed.command;
  if (!command || command.action !== "queueMeta") return null;
  if (typeof command.metaId !== "string" || !command.metaId) return null;
  const verdict = await verifyPlayOnFrame(parsed, authed, store, controlAllowed);
  return verdict.ok ? command : null;
}

function toMeta(command: InboundQueue): Meta {
  const type = META_TYPES.find((candidate) => candidate === command.metaType) ?? "movie";
  return { id: command.metaId, type, name: command.name ?? "", poster: command.poster };
}

function toEpisode(command: InboundQueue): PlayEpisode | undefined {
  if (typeof command.season !== "number" || typeof command.episode !== "number") return undefined;
  return { season: command.season, episode: command.episode };
}

export function PlayOnReceiver() {
  const isChild = useActiveProfileIsKid();
  const { tmdbKey } = useSettings().settings;
  const mayQueue = useEffectEvent(async (meta: Meta) => {
    if (!isChild) return true;
    const { mayChildHave } = await import("@/lib/made-for-children");
    return mayChildHave(tmdbKey, meta);
  });
  useEffect(() => {
    if (!isTauri) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    let last = Promise.resolve();
    void listen<{ clientId: number; raw: string; authed?: boolean }>("remote://cmd", (event) => {
      const raw = event.payload?.raw;
      if (!raw || !raw.includes("queueMeta")) return;
      const read = readQueueCommand(
        raw,
        event.payload.authed === true,
        hostTrustStore(),
        () => deviceOptions().remote,
      );
      // One after the other: a title that is looked up for longer keeps its place.
      last = last
        .then(async () => {
          const command = await read;
          if (!command) return;
          const meta = toMeta(command);
          if (await mayQueue(meta)) queueAdd(meta, toEpisode(command));
        })
        .catch(() => {});
    }).then((stop) => {
      if (cancelled) stop();
      else unlisten = stop;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);
  return null;
}
