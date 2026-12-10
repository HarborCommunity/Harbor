import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import type { Meta } from "@/lib/cinemeta";
import type { ScoredStream } from "@/lib/streams/types";
import { act, renderElement, source } from "./helpers/picker-dom.tsx";

const { PrimaryCard } = await import("@/views/play-picker/primary-card");
const { StremioRow } = await import("@/views/play-picker/stremio-row");
const { BpStreamRow } = await import("@/views/big-picture/bp-stream-row");
const { SourceDrawer } = await import("@/views/play-picker/source-drawer");

const ANIME = { id: "kitsu:1", type: "series", name: "A Show" } as Meta;
const EPISODE = { season: 1, episode: 4, name: "Rescue" };

let show: () => void;
/** Draws its content later: Harbor's settings do desktop work when they start inside the app. */
function Later({ children }: { children: React.ReactNode }) {
  const [on, setOn] = React.useState(false);
  show = () => setOn(true);
  return on ? children : null;
}

const LOOKS: Record<string, (stream: ScoredStream) => React.ReactNode> = {
  "the card of the first source": (stream) => (
    <PrimaryCard
      meta={ANIME}
      episode={EPISODE}
      stream={stream}
      debrids={[]}
      addonLogo={null}
      onPlay={() => undefined}
      onCache={() => undefined}
      resolving={false}
      queued={false}
      inSession={false}
    />
  ),
  "the Stremio row": (stream) => (
    <StremioRow stream={stream} failed={false} addonLogo={null} onPlay={() => undefined} isAnime />
  ),
  "the Big Picture row": (stream) => (
    <BpStreamRow
      stream={stream}
      logo={null}
      cachedOn={null}
      cached={false}
      isAnime
      isCurrent={false}
      remembered={false}
      resolving={false}
      failed={false}
      hostMatch={null}
      showName="A Show"
      episode={EPISODE}
      onPick={() => undefined}
    />
  ),
};

const LANGUAGES = ["English", "Japanese", "Russian"];

/** What a look draws: its marks, as whole pieces of text, and the languages of its flags. */
async function drawn(look: (stream: ScoredStream) => React.ReactNode, stream: ScoredStream) {
  const view = await renderElement(<Later>{look(stream)}</Later>);
  try {
    await act(() => show());
    const marks = [...document.querySelectorAll("span")]
      .map((span) => span.textContent)
      .filter((text) => text && /^(?:SUB|DUB|DUAL)(?: · [A-Z]{3})?$/.test(text));
    const flags = [...document.querySelectorAll("img[alt]")]
      .map((img) => img.getAttribute("alt"))
      .filter((alt) => alt && LANGUAGES.includes(alt));
    return { marks, flags: [...new Set(flags)] };
  } finally {
    await view.unmount();
  }
}

const marksOf = async (look: (stream: ScoredStream) => React.ReactNode, stream: ScoredStream) =>
  (await drawn(look, stream)).marks;

const anime = (partial: Partial<ScoredStream>) => source("[A] A Show - 04 (1080p).mkv", partial);

const DRAWER = (stream: ScoredStream) => (
  <SourceDrawer
    open
    onToggle={() => undefined}
    count={1}
    addonCount={1}
    usedAddons={[]}
    streams={[stream]}
    debrids={[]}
    getAddonLogo={() => null}
    onPlay={() => undefined}
    resolvingId={null}
    showName="A Show"
    episode={EPISODE}
  />
);

const { "the Stremio row": STREMIO, ...FLAGGED } = LOOKS;
for (const [name, look] of Object.entries(FLAGGED)) {
  test(`${name} flags beside its mark the languages the source says are spoken`, async () => {
    const russian = anime({
      dubSub: "dual",
      soundLanguages: ["Russian", "Japanese"],
      audioLanguages: ["Multi", "Russian", "Japanese", "English"],
    });
    assert.deepEqual((await drawn(look, russian)).flags, ["Russian", "Japanese"]);
    const old = anime({
      dubSub: undefined,
      soundLanguages: undefined,
      audioLanguages: ["English", "Japanese"],
    });
    assert.deepEqual((await drawn(look, old)).flags, ["English", "Japanese"], "never read");
  });
}

for (const [name, look] of Object.entries({ ...FLAGGED, "the list of other sources": DRAWER })) {
  test(`${name} flags an anime source with no mark by what it says is spoken`, async () => {
    const raw = anime({ dubSub: null, soundLanguages: ["Japanese"], audioLanguages: ["English"] });
    assert.deepEqual((await drawn(look, raw)).flags, ["Japanese"]);
    const plain = anime({ dubSub: null, soundLanguages: [], audioLanguages: ["English"] });
    assert.deepEqual((await drawn(look, plain)).flags, [], "a size's GB is no English");
    const old = anime({ dubSub: undefined, audioLanguages: ["English", "Japanese"] });
    assert.deepEqual((await drawn(look, old)).flags, ["English", "Japanese"], "never read");
  });
}

test("the list of other sources, which shows no mark, flags what a source says is spoken", async () => {
  const russian = anime({
    dubSub: "dual",
    soundLanguages: ["Russian"],
    audioLanguages: ["English", "Japanese"],
  });
  assert.deepEqual((await drawn(DRAWER, russian)).flags, ["Russian"]);
});

test("the Stremio row, which shows no flags, names a dub that is not English", async () => {
  const mark = (partial: Partial<ScoredStream>) => marksOf(STREMIO, anime(partial));
  assert.deepEqual(await mark({ dubSub: "dub", soundLanguages: ["English"] }), ["DUB"]);
  assert.deepEqual(await mark({ dubSub: "dual", soundLanguages: ["Portuguese", "Japanese"] }), [
    "DUAL · POR",
  ]);
  assert.deepEqual(
    await mark({ dubSub: "dual", soundLanguages: ["Italian", "English", "Japanese"] }),
    ["DUAL"],
    "an English dub among them",
  );
  assert.deepEqual(await mark({ dubSub: "dub", soundLanguages: ["Spanish (Latin America)"] }), [
    "DUB · LAT",
  ]);
  assert.deepEqual(await mark({ dubSub: "dub", soundLanguages: ["Ukrainian"] }), ["DUB · UKR"]);
  assert.deepEqual(await mark({ dubSub: "dual", soundLanguages: ["Japanese"] }), ["DUAL"]);
});

for (const [name, look] of Object.entries(LOOKS)) {
  test(`${name} keeps the mark of a source that names no language`, async () => {
    const several = anime({ dubSub: "dual", soundLanguages: [], audioLanguages: ["Multi"] });
    assert.deepEqual(await marksOf(look, several), ["DUAL"]);
  });

  test(`${name} marks an anime source by what the source says`, async () => {
    const russian = anime({
      dubSub: "dub",
      soundLanguages: ["Russian"],
      audioLanguages: ["Russian", "English", "Japanese"],
    });
    assert.deepEqual(await marksOf(look, russian), [look === STREMIO ? "DUB · RUS" : "DUB"]);
    const plain = anime({ dubSub: null, soundLanguages: [], audioLanguages: ["English"] });
    assert.deepEqual(await marksOf(look, plain), [], "a language nobody named is no dub");
  });

  test(`${name} marks a source that was never read by its languages`, async () => {
    const old = anime({ dubSub: undefined, audioLanguages: ["English", "Japanese"] });
    assert.deepEqual(await marksOf(look, old), ["DUAL"]);
  });
}
