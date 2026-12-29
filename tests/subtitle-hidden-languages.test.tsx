import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { TrackInfo } from "../src/lib/player/bridge";
import { splitTracksByPreferredLanguage } from "../src/lib/subtitles/language";

const HIDDEN_NOTE = "{count} hidden by Subtitle languages in Settings";
const NONE_IN_YOUR_LANGUAGES = "No subtitles in your languages right now.";
const ONLY_EMBEDDED = "Only embedded subtitles are available right now.";

const sub = (id: string, lang: string | undefined, extra: Partial<TrackInfo> = {}): TrackInfo => ({
  id,
  label: `Track ${id}`,
  kind: "subtitle",
  selected: false,
  lang,
  ...extra,
});

test("the split says which tracks the preferred languages hide", () => {
  const tracks = [sub("1", "ger"), sub("2", "eng"), sub("3", "jpn"), sub("4", "fre")];
  const split = splitTracksByPreferredLanguage(tracks, ["English"], (t) => t.id === "4");
  assert.deepEqual(
    split.shown.map((t) => t.id),
    ["2", "4"],
  );
  assert.deepEqual(
    split.hidden.map((t) => t.id),
    ["1", "3"],
  );
  const all = splitTracksByPreferredLanguage(tracks, []);
  assert.equal(all.shown.length, 4);
  assert.equal(all.hidden.length, 0);
});

async function mountPanel(
  tracks: TrackInfo[],
  preferredLanguages: string[],
  resumeId?: string | null,
  pictureSubtitlesOnly = false,
  bigPicture = false,
) {
  const choices: (string | null)[] = [];
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost" });
  const globals = {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
    requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const saved = Object.keys(globals).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const { MenuBody } = await import("../src/components/player/subtitle-menu/menu-body");
  const Panel = bigPicture
    ? (await import("../src/views/big-picture/player/bp-player-subtitles")).BpPlayerSubtitles
    : MenuBody;
  const { SettingsProvider } = await import("../src/lib/settings");
  const { ContextMenuProvider } = await import("../src/lib/context-menu");
  const { publishSubtitleSearch } =
    await import("../src/components/player/subtitle-menu/subtitle-search-store");
  // The search has finished and found nothing, which is when the panel sums up what it has.
  publishSubtitleSearch({
    status: "idle",
    lastAdded: null,
    hints: { release: "The.Example.S02E03.1080p.WEB-DL.H.264-LongReleaseGroup.mkv" },
    generated: [],
    refresh: () => {},
    dismiss: () => {},
  });
  const root = createRoot(document.getElementById("root")!);
  const render = (key: string) =>
    act(async () =>
      root.render(
        <SettingsProvider>
          <ContextMenuProvider>
            <Panel
              key={key}
              tracks={tracks}
              pictureSubtitlesOnly={pictureSubtitlesOnly}
              selectedId={null}
              delaySec={0}
              resumeId={resumeId}
              onSelect={(id) => choices.push(id)}
              onDelay={() => {}}
              onAddSubtitle={async () => true}
              preferredLanguages={preferredLanguages}
              onClose={() => {}}
            />
          </ContextMenuProvider>
        </SettingsProvider>,
      ),
    );
  await render("initial");
  const text = () => document.getElementById("root")!.textContent ?? "";
  const press = (label: string) =>
    act(async () => {
      const button = [...document.querySelectorAll("button")].find(
        (candidate) => candidate.textContent === label,
      );
      assert.ok(button, `no button: ${label}`);
      button.click();
    });
  const close = async () => {
    await act(async () => root.unmount());
    publishSubtitleSearch(null);
    dom.window.close();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  };
  return { text, press, close, choices, reopen: () => render("reopened") };
}

for (const bigPicture of [false, true]) {
  test(`${bigPicture ? "TV" : "standard"} subtitle rows can show full filenames alongside source grouping`, async () => {
    const release = "The.Example.S02E03.1080p.WEB-DL.DDP5.1.H.264-LongReleaseGroup.en.srt";
    const panel = await mountPanel(
      [
        sub("7", "eng", {
          title: "English captions",
          release,
          external: true,
          provider: "SubDL",
          codec: "subrip",
          hearingImpaired: true,
        }),
      ],
      ["English"],
      null,
      false,
      bigPicture,
    );
    try {
      const row = () =>
        [
          ...document.querySelectorAll(
            bigPicture ? "button[aria-pressed]" : "[data-subtitle-row] button",
          ),
        ].find((button) => button.textContent?.includes(release));
      assert.ok(panel.text().includes("SUBRIP"));
      if (!bigPicture) assert.equal(row(), undefined);
      await panel.press("Full filenames");
      assert.ok(row()?.textContent?.includes("SubDL"));
      assert.ok(!row()?.textContent?.includes("SUBRIP"));
      assert.ok(row()?.textContent?.includes("Hearing impaired"));
      assert.ok(
        [...row()!.querySelectorAll("strong")].some((el) => el.textContent === "LongReleaseGroup"),
      );
      assert.deepEqual(
        [...row()!.querySelectorAll("mark")].map((el) => el.textContent),
        ["1080p", "WEB-DL", "LongReleaseGroup"],
      );
      await panel.press("Sort by source");
      assert.ok(!row()?.textContent?.includes("SubDL"));
      assert.ok(panel.text().includes("SubDL"));
      await panel.reopen();
      for (const label of ["Sort by source", "Full filenames"]) {
        const button = [...document.querySelectorAll("button")].find(
          (b) => b.textContent === label,
        );
        assert.equal(button?.getAttribute("aria-pressed"), "true");
      }
      assert.deepEqual(panel.choices, []);
      assert.ok(row());
      await act(async () => row()!.click());
      assert.deepEqual(panel.choices, ["7"]);
      await panel.press("Full filenames");
      assert.ok(panel.text().includes("SUBRIP"));
    } finally {
      await panel.close();
    }
  });

  test(`${bigPicture ? "TV" : "standard"} recommendations identify the same file as the list`, async () => {
    const filename = "Show.S01E02.ass";
    const panel = await mountPanel(
      [
        sub("8", "en", {
          external: true,
          title: "English captions",
          subtitleFilename: filename,
          release: "Show.S01.Complete",
          matchConfidence: "exact",
          matchScore: 100,
          provider: "SubDL",
        }),
      ],
      ["English"],
      null,
      false,
      bigPicture,
    );
    try {
      await panel.press("Full filenames");
      assert.equal(panel.text().split(filename).length - 1, 2);
      if (bigPicture) assert.ok(panel.text().includes("Best match"));
    } finally {
      await panel.close();
    }
  });
}

test("when the language setting hides every embedded track, the panel says so and can show them", async () => {
  const panel = await mountPanel(
    [sub("1", "ger", { title: "Deutsch" }), sub("2", "fre", { title: "Français" })],
    ["English"],
  );
  try {
    assert.ok(!panel.text().includes(ONLY_EMBEDDED), "claims embedded tracks over an empty list");
    assert.ok(panel.text().includes(NONE_IN_YOUR_LANGUAGES));
    assert.ok(panel.text().includes("2 hidden by Subtitle languages in Settings"));
    assert.ok(!panel.text().includes("Deutsch"));

    await panel.press("Show all");
    assert.ok(panel.text().includes("Deutsch"));
    assert.ok(panel.text().includes("Français"));
    assert.ok(!panel.text().includes("hidden by Subtitle languages in Settings"));
    assert.ok(panel.text().includes(ONLY_EMBEDDED));
  } finally {
    await panel.close();
  }
});

test("tracks in other languages are counted beside the ones the panel lists", async () => {
  const panel = await mountPanel(
    [
      sub("1", "eng", { title: "Plain English" }),
      sub("2", "enm", { title: "With honorifics" }),
      sub("3", "ger", { title: "Deutsch" }),
    ],
    ["English"],
  );
  try {
    assert.ok(panel.text().includes("Plain English"));
    assert.ok(panel.text().includes("With honorifics"));
    assert.ok(!panel.text().includes("Deutsch"));
    assert.ok(panel.text().includes(ONLY_EMBEDDED));
    assert.ok(panel.text().includes("1 hidden by Subtitle languages in Settings"));

    await panel.press("Show all");
    assert.ok(panel.text().includes("Deutsch"));
  } finally {
    await panel.close();
  }
});

test("nothing is said about hidden tracks when the setting hides none", async () => {
  const panel = await mountPanel([sub("1", "eng", { title: "Plain English" })], ["English"]);
  try {
    assert.ok(!panel.text().includes("hidden by Subtitle languages in Settings"));
  } finally {
    await panel.close();
  }
});

test("the TV subtitle panel counts the hidden tracks and offers them too", async () => {
  const tv = await readFile(
    new URL("../src/views/big-picture/player/bp-player-subtitles.tsx", import.meta.url),
    "utf8",
  );
  assert.match(tv, /splitTracksByPreferredLanguage\(/);
  assert.ok(tv.includes(JSON.stringify(HIDDEN_NOTE)));
  assert.match(tv, /hidden\.length > 0 && \([\s\S]*?label=\{t\("Show all"\)\}/);
});

test("the new subtitle panel texts are translated in every language", async () => {
  const { LANGUAGES } = await import("../src/lib/i18n/languages");
  for (const { code } of LANGUAGES) {
    if (code === "en") continue;
    const catalog = (await import(`../src/lib/i18n/locales/${code}.ts`)).default as Record<
      string,
      string
    >;
    for (const key of [
      HIDDEN_NOTE,
      NONE_IN_YOUR_LANGUAGES,
      "Picture subtitles need a paired computer.",
      "Full filenames",
    ]) {
      assert.ok(catalog[key]?.trim() && catalog[key] !== key, `${code}: missing ${key}`);
    }
    assert.ok(catalog[HIDDEN_NOTE].includes("{count}"), `${code}: the count is gone`);
  }
});

test("the phone toggle restores the last track even outside preferred languages", async () => {
  const panel = await mountPanel(
    [sub("1", "eng"), sub("2", "fre", { external: true })],
    ["English"],
    "2",
  );
  try {
    await panel.press("Off");
    assert.deepEqual(panel.choices, ["2"]);
  } finally {
    await panel.close();
  }
});

test("a file with only picture tracks explains the pairing requirement", async () => {
  const panel = await mountPanel([], [], null, true);
  try {
    assert.ok(panel.text().includes("Picture subtitles need a paired computer."));
  } finally {
    await panel.close();
  }
});

test("the browser TV menu has no file picker and offers a second slot only for text", async () => {
  const panel = await mountPanel(
    [sub("p", "eng", { codec: "hdmv_pgs_subtitle" }), sub("s", "eng", { codec: "subrip" })],
    ["English"],
    null,
    false,
    true,
  );
  try {
    const labels = [...document.querySelectorAll("[data-bp-chip]")].map((el) => el.textContent);
    assert.ok(!labels.includes("Load file"));
    assert.equal(labels.filter((label) => label === "2nd").length, 1);
  } finally {
    await panel.close();
  }
});
