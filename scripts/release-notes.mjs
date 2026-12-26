#!/usr/bin/env node
// Render Shipyard's notes for a release, or summarize the commits between two refs.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [from, to = "HEAD"] = process.argv.slice(2);
if (!from || (from === "--installer" && !/^\d+\.\d+\.\d+$/.test(to))) {
  console.error(
    "usage: node scripts/release-notes.mjs --installer <version> | <from-ref> [to-ref]",
  );
  process.exit(1);
}

if (from === "--installer") {
  const file = new URL(`../installer/changelog/${to}-changelog.json`, import.meta.url);
  const note = JSON.parse(readFileSync(file, "utf8")).notes[to];
  const lines = [`# ${note.title}`, "", note.intro];
  for (const { heading, items } of note.sections) {
    lines.push("", `## ${heading}`, "");
    for (const item of items) {
      lines.push(`- ${item.replace(/^(.+?) — /, "**$1** — ")}`);
    }
  }
  process.stdout.write(lines.join("\n") + "\n");
} else {
  printCommits(from, to);
}

function printCommits(from, to) {
  const log = execFileSync("git", ["log", "--no-merges", "--format=%s", `${from}..${to}`], {
    encoding: "utf8",
  });

  const GROUPS = [
    ["Features", /^feat$/],
    ["Fixes", /^fix$/],
    ["Performance", /^perf$/],
    ["Documentation", /^docs$/],
    ["Build and CI", /^(ci|build)$/],
    ["Other", /.*/],
  ];
  const sections = new Map(GROUPS.map(([name]) => [name, []]));

  for (const subject of log
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const match = subject.match(/^(\w+)(?:\(([^)]+)\))?!?:\s*(.+)$/);
    const type = match ? match[1] : "";
    const scope = match?.[2];
    const text = match ? match[3] : subject;
    const line = `${text.charAt(0).toUpperCase()}${text.slice(1)}${scope ? ` (${scope})` : ""}`;
    const [name] = GROUPS.find(([, re]) => re.test(type));
    sections.get(name).push(line);
  }

  const out = [];
  for (const [name, lines] of sections) {
    if (!lines.length) continue;
    out.push(`### ${name}`, "", ...lines.map((l) => `- ${l}`), "");
  }
  console.log(out.length ? out.join("\n").trimEnd() : "No changes since the previous release.");
}
