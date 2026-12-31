import { loadSource } from "./helpers/load-source";
import * as metadata from "../src/lib/music/track-metadata";
import * as gate from "../src/lib/music/presence-gate";
import * as links from "../src/lib/music/deep-link";
import { DEFAULT_PLAYLIST_FILTERS, filterPlaylist } from "../src/lib/music/playlist-filters";
import { musicSearchTop, rankMusicItems } from "../src/lib/music/search-ranking";
import "./_localstorage-stub.ts";
import {
  playbackCredit,
  effectiveTrack,
  saveTrackMetadata,
  subscribeTrackMetadata,
} from "../src/lib/music/track-metadata";
import { adoptRequestedIdentity } from "../src/lib/music/queue-source";
import assert from "node:assert/strict";
import test from "node:test";
import { musicTrackCredit } from "../src/lib/music/track-identity";
import type { MusicTrack } from "../src/lib/music/types";

const song: MusicTrack = {
  connectorId: "soundcloud",
  id: "123",
  sourceId: "456",
  title: "Gardenia - Malice Mizer",
  artist: "Malice Mizer",
  album: "Original",
  durationSeconds: 240,
  durationLabel: "4:00",
  artwork: "",
};

test("recording credit removes one complete, unambiguous artist at either edge", () => {
  for (const title of [song.title, " MALICE  MIZER  —  Gardenia ", "Gardenia – malice mizer"]) {
    assert.deepEqual(musicTrackCredit({ ...song, title }), {
      title: "Gardenia",
      artist: song.artist,
    });
  }
  for (const title of [
    "Gardenia (Live)",
    "Gardenia - Remastered",
    "Gardenia - Malice Mizer Remix",
    "Gardenia-Malice Mizer",
    "Malice Mizer - Malice Mizer",
    "Malice Mizer - Gardenia - Malice Mizer",
    "Gardenia - Malice",
    "Malice Mizer - Remix",
    "Malice Mizer - ",
    "Gardenia - Malice Mizer feat. Guest",
  ]) {
    assert.equal(musicTrackCredit({ ...song, title }).title, title);
  }
  assert.equal(
    musicTrackCredit({ ...song, title: "Malice Mizer - Gardenia (Live)" }).title,
    "Gardenia (Live)",
  );
});

test("stored metadata cannot override provider or playback fields", () => {
  const { key } = playbackCredit(song);
  const fields = { title: "Custom", artist: "Band", album: "Other" };
  localStorage.setItem(
    key,
    JSON.stringify({ ...fields, id: "other", connectorId: "fake", sourceId: "other" }),
  );
  try {
    assert.deepEqual(effectiveTrack({ ...song }), { ...song, ...fields });
  } finally {
    localStorage.removeItem(key);
  }
});

test("an explicit credit follows the requested recording across playback sources and restores cleanly", async () => {
  const other = { ...song, connectorId: "local" };
  const playing = adoptRequestedIdentity({ ...other, id: "audio" }, song);
  const edit = { title: "Gardenia - Band", artist: "Band", album: "" };
  const scope = (id: string) =>
    localStorage.setItem(
      "harbor.profiles.v1",
      JSON.stringify({ activeId: id, profiles: [{ id }] }),
    );
  scope("one");
  const published: string[] = [];
  const stop = subscribeTrackMetadata(() => published.push(effectiveTrack(playing).title));
  try {
    const before = playbackCredit(playing);
    assert.equal(before.automatic.title, "Gardenia");
    await saveTrackMetadata(song, edit);
    const { buildRemoteMusicState } = loadSource("src/lib/remote/music-session.ts", {
      "@/lib/music/track-metadata": metadata,
      "@/lib/music/player": {
        getMusicState: () => ({ current: playing, queue: [song], queueIndex: 0 }),
      },
      "@/lib/music/audio-settings": { musicVolumeCeiling: () => 1 },
    });
    const remote = buildRemoteMusicState();
    assert.equal(remote.title, edit.title);
    assert.equal(remote.artist, edit.artist);
    assert.equal(remote.id, playing.id);
    assert.equal(remote.queue[0].title, edit.title);
    assert.equal(remote.queue[0].id, song.id);
    const display = effectiveTrack(playing);
    assert.equal(display.id, "audio");
    assert.equal(display.connectorId, "local");
    assert.equal(display.collectionOrigin?.title, edit.title);
    assert.deepEqual(musicTrackCredit(playing), { title: edit.title, artist: edit.artist });
    assert.equal(display.album, "");
    assert.equal(effectiveTrack(other).title, "Gardenia");
    assert.deepEqual(playbackCredit(playing).edit, edit);
    assert.equal(playbackCredit(playing).key, before.key);
    assert.equal(playing.title, "Gardenia - Malice Mizer");
    scope("two");
    assert.equal(effectiveTrack(song).title, "Gardenia");
    assert.notEqual(playbackCredit(playing).key, before.key);
    scope("one");
    assert.equal(effectiveTrack({ ...song }).title, edit.title);
    await saveTrackMetadata(playing, null);
    assert.equal(effectiveTrack(display).title, "Gardenia");
    assert.equal(effectiveTrack(playing).album, "Original");
    assert.deepEqual(published, [edit.title, "Gardenia"]);
  } finally {
    stop();
    localStorage.removeItem("harbor.profiles.v1");
  }
});

test("Discord updates the active song and links on edit even without a playback tick", async () => {
  const sent: Array<{ title: string; artist: string; album?: string; trackUrl: string } | null> =
    [];
  const { startMusicPresence } = loadSource("src/lib/music/presence.ts", {
    "./track-metadata": metadata,
    "./presence-gate": gate,
    "./deep-link": links,
    "@/lib/discord/presence": {
      setMusicPresence: (value: (typeof sent)[number]) => sent.push(value),
    },
    "./player": {
      getMusicState: () => ({ phase: "playing", current: song, currentTime: 9, duration: 240 }),
      subscribeMusic: () => () => {},
    },
  }) as typeof import("../src/lib/music/presence");
  const stop = startMusicPresence();
  try {
    assert.equal(sent[0]?.title, "Gardenia");
    await saveTrackMetadata(
      { ...song, id: "other" },
      { title: "Else", artist: "Someone", album: "" },
    );
    assert.equal(sent.length, 1);
    await saveTrackMetadata(song, { title: "Revised", artist: "Band", album: "New Album" });
    assert.equal(sent[1]?.artist, "Band");
    assert.equal(sent[1]?.album, "New Album");
    assert.equal(sent[1]?.title, "Revised");
    assert.ok(sent[1]?.trackUrl.endsWith("track/Band/Revised"));
    await saveTrackMetadata(song, null);
    assert.equal(sent[2]?.title, "Gardenia");
  } finally {
    stop();
    await saveTrackMetadata(song, null);
    await saveTrackMetadata({ ...song, id: "other" }, null);
  }
});

test("external subscribers refresh when another Nuvio account uses the same slot", async () => {
  const previous = globalThis.window;
  const events = new EventTarget();
  Object.assign(globalThis, { window: events });
  const switchTo = (id: string) => {
    localStorage.setItem(
      "harbor.nuvio.state.v1",
      JSON.stringify({ accountId: id, activeProfileIndex: 1 }),
    );
    events.dispatchEvent(new Event("harbor:nuvio-state-changed"));
  };
  localStorage.setItem("harbor.account-provider", "nuvio");
  switchTo("one");
  await saveTrackMetadata(song, { title: "First", artist: "One", album: "" });
  const received: string[] = [];
  const stop = subscribeTrackMetadata(() => received.push(effectiveTrack(song).title));
  try {
    switchTo("two");
    switchTo("two");
    switchTo("one");
    assert.deepEqual(received, ["Gardenia", "First"]);
  } finally {
    stop();
    await saveTrackMetadata(song, null);
    localStorage.removeItem("harbor.account-provider");
    localStorage.removeItem("harbor.nuvio.state.v1");
    Object.assign(globalThis, { window: previous });
  }
});

test("playlist search and result ranking match edited metadata and return provider entries", async () => {
  const edit = { title: "New title", artist: "Another", album: "Spring" };
  const tracks = [song, { ...song, id: "other", title: "Different" }];
  const search = () =>
    filterPlaylist(tracks, { ...DEFAULT_PLAYLIST_FILTERS, query: "New Spring Another" });
  assert.deepEqual(search(), []);
  try {
    await saveTrackMetadata(song, edit);
    assert.equal(search()[0], song);
    const results = rankMusicItems({ tracks, artists: [], albums: [], playlists: [] }, "New title");
    assert.equal(results[0].item.id, song.id);
    assert.equal(results[0].relevance, 1);
    const competing = {
      tracks,
      artists: [],
      albums: [],
      playlists: [{ id: "list", name: edit.title, artwork: [] }],
    };
    assert.equal(rankMusicItems(competing, edit.title)[0].item.id, song.id);
    assert.equal(musicSearchTop(competing, edit.title)?.id, song.id);
    assert.equal(song.title, "Gardenia - Malice Mizer");
  } finally {
    await saveTrackMetadata(song, null);
  }
  assert.deepEqual(search(), []);
});

test("an edit publishes only the credit and scoped key to native playback, including restore", async () => {
  const calls: Array<{ name: string; args: unknown }> = [];
  const internals = {
    invoke: async (name: string, args: unknown) => {
      calls.push({ name, args });
    },
  };
  const before = playbackCredit(song);
  const edit = { title: "Gardenia (Live)", artist: "Band", album: "Recorded" };
  Object.assign(window, { __TAURI_INTERNALS__: internals });
  try {
    await saveTrackMetadata(song, edit);
    await saveTrackMetadata(song, null);
    assert.deepEqual(
      calls.filter((call) => call.name.startsWith("music_")),
      [
        { name: "music_update_track_credit", args: { key: before.key, edit } },
        { name: "music_update_track_credit", args: { key: before.key, edit: null } },
      ],
    );
  } finally {
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  }
});
