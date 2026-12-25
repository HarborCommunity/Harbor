import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import type { ReactElement, ReactNode } from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as releaseLabel from "../src/lib/subtitles/release-label";
import * as releaseMatch from "../src/lib/subtitles/release-match";

type Opened = { label: string; details: { quality?: string } };
type Props = { children?: ReactNode; onClick?: (event: unknown) => void };

function trackRow(mediaTitle?: string) {
  const opened: Opened[] = [];
  const none = () => null;
  const dependencies: Record<string, unknown> = {
    "react/jsx-runtime": jsxRuntime,
    "lucide-react": { Check: none, Info: none, Languages: none },
    "@/components/facts": { Facts: none },
    "@/components/hover-tooltip": { HoverTooltip: none },
    "@/lib/context-menu": {
      useContextMenu: () => ({ openAt: (_at: object, target: Opened) => opened.push(target) }),
    },
    "@/lib/player/sub-format": { isImageSubTrack: () => false },
    "@/lib/subtitles/release-label": releaseLabel,
    "@/lib/subtitles/release-match": releaseMatch,
    "@/lib/subtitles/track-label": {
      subtitleTrackLanguageLabel: () => "English",
      subtitleTrackTitle: () => "Track",
    },
    "@/lib/subtitles/save-to-disk": {},
    "@/lib/player/imported-subs": { useImportedSubs: () => new Set() },
    "@/lib/i18n": { useT: () => (message: string) => message },
    "@/lib/subtitles/classification-labels": { subtitleClassificationLabels: () => [] },
    "./overflow-marquee": { OverflowMarquee: none },
  };
  const source = readFileSync(
    new URL("../src/components/player/subtitle-menu/variant-row.tsx", import.meta.url),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const exports: any = {};
  new Function("require", "exports", code)((id: string) => {
    assert.ok(id in dependencies, `Unexpected module ${id}`);
    return dependencies[id];
  }, exports);
  const release = "Charlottes.Web.2006.1080p.x264";
  const props = { track: { id: "1", release, title: release }, mediaTitle, rank: 1, onPick() {} };
  const row: ReactElement<Props> = exports.VariantRow(props);
  const info = [row.props.children].flat().at(-1) as ReactElement<Props>;
  info.props.onClick!({ currentTarget: { getBoundingClientRect: () => ({}) } });
  return [opened[0].label, opened[0].details.quality];
}

test("an added subtitle's row does not take a word of the title for its source", () => {
  assert.deepEqual(trackRow(), ["WEB-DL · 1080p · x264", "1080p · WEBDL"]);
  assert.deepEqual(trackRow("Charlotte's Web"), ["1080p · x264", "1080p"]);
});
