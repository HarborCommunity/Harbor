// Pipe one Code Quality run from gh into stdin. Keep incomplete jobs out of totals.
// gh run view <id> --repo <owner>/Harbor --json createdAt,headSha,attempt,status,jobs | node scripts/benchmark-ci.mjs
import { readFileSync } from "node:fs";

const run = JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, ""));
if (run.attempt !== 1)
  throw new Error("Use a fresh run. Retries share the original creation time.");

function seconds(start, end) {
  const duration = (Date.parse(end) - Date.parse(start)) / 1000;
  if (!Number.isFinite(duration) || duration < 0) throw new Error("Invalid job timestamps");
  return duration;
}

function summarize(jobs) {
  if (!jobs.length || jobs.some((job) => job.status !== "completed")) return null;
  const executed = jobs.filter((job) => job.conclusion !== "skipped");
  if (!executed.length) return null;
  const durations = executed.map((job) => seconds(job.startedAt, job.completedAt));
  return {
    jobs: executed.length,
    unsuccessful: executed.filter((job) => job.conclusion !== "success").map((job) => job.name),
    // Include queue time and dependencies in user wait, but never in runner usage.
    wallSeconds: Math.max(...executed.map((job) => seconds(run.createdAt, job.completedAt))),
    runnerSeconds: durations.reduce((sum, duration) => sum + duration, 0),
    roundedMinutes: durations.reduce(
      (sum, duration) => sum + Math.max(1, Math.ceil(duration / 60)),
      0,
    ),
  };
}

const tests = run.jobs.filter((job) => job.name.startsWith("Tests "));
const native = run.jobs.filter((job) => /^(Native\b|Detect native changes$)/.test(job.name));
const total = Number(tests[0]?.name.split(" of ")[1]);
const completeMatrix = tests.length === total;
const ran = (name) => native.some((job) => job.name === name && job.conclusion !== "skipped");
const completeNative =
  ran("Native") || (ran("Detect native changes") && ran("Native (check)") && ran("Native (test)"));
console.log(
  JSON.stringify(
    {
      head: run.headSha,
      tests: completeMatrix ? summarize(tests) : null,
      native: completeNative ? summarize(native) : null,
      frontend: summarize(run.jobs.filter((job) => job.name === "Frontend")),
      workflow: run.status === "completed" ? summarize(run.jobs) : null,
    },
    null,
    2,
  ),
);
