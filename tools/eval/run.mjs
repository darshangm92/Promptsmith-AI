// EVL-01: explicit modes. Only local runs support resume.
import { randomUUID, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { SYSTEM_PROMPT } from "../../background/prompts/lyra.js";
import { configuration, estimate, maxRetries } from "../../shared/eval/cost.js";
import { summarize } from "../../shared/eval/summary.js";
import { scoringPolicy } from "../../shared/eval/protocol.js";
import { createClient, scrub } from "./client.mjs";
import { mockTransport } from "./mock.mjs";
import { evaluate } from "./pipeline.mjs";
import { localOptions, runLocal } from "./local.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const frozen = "68636412f67479021b53e6de5c8bc1787a06bb923c7b19c0ec936fc422885e9f";
const digest = s => createHash("sha256").update(s).digest("hex");

export function options(args) {
  const { values, tokens } = parseArgs({ args, tokens: true, options: {
    "dry-run": { type: "boolean" }, live: { type: "boolean" }, faults: { type: "boolean" },
    profile: { type: "string" }, seed: { type: "string" }, "limit-usd": { type: "string" },
    local: { type: "boolean" }, "judge-trial": { type: "boolean" }, baseline: { type: "boolean" },
    check: { type: "boolean" }, resume: { type: "string" }, "trial-id": { type: "string" },
    "matcher-check": { type: "boolean" }, rehearsal: { type: "boolean" },
    "server-log": { type: "string" },
  } });
  if (new Set(tokens.map(t => t.name)).size !== tokens.length) throw new Error("Duplicate argument");
  if (values.profile === "local" || ["local", "judge-trial", "check", "baseline", "matcher-check", "rehearsal", "resume", "trial-id", "server-log"]
    .some(k => Object.hasOwn(values, k))) return localOptions(values);
  const dryRun = !!values["dry-run"];
  const profile = values.profile ?? "balanced";
  const limit = values["limit-usd"];
  const seed = values.seed ?? "20261216";
  if (dryRun === !!values.live ||
      !/^\d{1,10}$/.test(seed) || (dryRun && limit !== undefined) ||
      (!dryRun && (values.faults || !values.profile || !/^\d{1,6}(\.\d{1,6})?$/.test(limit) || Number(limit) <= 0))) {
    throw new Error("Invalid evaluation arguments");
  }
  return { dryRun, faults: !!values.faults, profile, seed: Number(seed), limitUsd: dryRun ? null : Number(limit),
    roles: configuration(profile), maxRetries };
}

// EVL-01: an exclusive directory and exclusive files, with append-only journals
// for in-flight requests, completed attempts and completed cases.
export function archive(parent, config, secrets) {
  const path = join(parent, config.runId);
  mkdirSync(parent, { recursive: true });
  mkdirSync(path, { mode: 0o700 });
  const streams = new Set();
  const stamp = { runId: config.runId, data: config.data };
  const encode = (value, spaces) => {
    const encoded = JSON.stringify(value, (_key, v) => typeof v === "string" ? scrub(v, secrets) : v, spaces);
    // EVL-01: cover echoes in property names as well as values.
    return secrets.reduce((s, key) => s.replaceAll(key, "[redacted]"), encoded) + "\n";
  };
  const write = (file, obj) => writeFileSync(join(path, file + ".json"), encode({ ...stamp, ...obj }, 2),
    { flag: "wx", mode: 0o600 });
  const append = (file, record) => {
    const output = join(path, file + ".jsonl");
    if (!streams.has(file)) {
      writeFileSync(output, "", { flag: "wx", mode: 0o600 });
      streams.add(file);
    }
    appendFileSync(output, encode({ ...stamp, record }));
  };
  write("config", config);
  return { append, write };
}

// EVL-01: fetch credentials only for a live invocation with a positive ceiling.
// Never print exception messages, headers, environment values or provider text.
function liveKeys() {
  const keys = { openai: process.env.OPENAI_API_KEY, anthropic: process.env.ANTHROPIC_API_KEY };
  if (!Object.values(keys).every(k => typeof k === "string" && /^[A-Za-z0-9._-]{8,512}$/.test(k))) {
    throw new Error("Provider environment incomplete");
  }
  return keys;
}

function printEstimate(estimate) {
  console.log("Planning estimates only. Calls / input tokens / output tokens / USD");
  for (const [name, plan] of Object.entries(estimate.scenarios)) {
    const format = row => [row.calls, row.input, row.output, row.usd.toFixed(6)].join(" / ");
    console.log(name, format(plan));
    for (const [job, row] of Object.entries(plan.rows)) console.log(" ", job, format(row));
    for (const [provider, row] of Object.entries(plan.providers)) console.log("  subtotal", provider, format(row));
  }
  console.log("All attempts at maximum capacity before a cap, USD", estimate.stress.usd.toFixed(6));
  console.log("Proposed maximum USD", estimate.proposedLimitUsd, "(requires owner approval)");
}

function printSummary(summary) {
  console.log("Controls", summary.controls.map(c => [c.id, c.passed]));
  for (const [split, cohort] of Object.entries(summary.cohorts)) {
    for (const [pair, r] of Object.entries(cohort.comparisons)) {
      console.log(split, pair, r.covered + "/" + r.total, "W/L/T/F",
        [r.wins, r.losses, r.ties, r.failures].join("/"), r.conclusion,
        "contrary votes", r.judgeDisagreements, "overrides", r.deterministicOverrides, "excluded", r.excluded.join(",") || "none");
    }
  }
  console.log("Usage estimate USD", summary.usage.usageEstimateUsd.toFixed(6),
    "attempts missing usage", summary.usage.missingUsageAttempts.length,
    "Reported USD", summary.usage.actualUsd ?? "unavailable", "Held USD", summary.heldUsd.toFixed(6));
  console.log("Score SHA-256", summary.scoreSha256);
}

export async function run(args) {
  const settings = options(args);
  const source = readFileSync(join(root, "evals/cases.json"), "utf8");
  if (digest(source.replaceAll("\r\n", "\n")) !== frozen) throw new Error("Case version mismatch");
  const cases = JSON.parse(source);
  const git = args => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  if (settings.profile === "local") return runLocal(settings, {
    commit: git(["rev-parse", "HEAD"]), dirty: !!git(["status", "--porcelain"]), node: process.version,
    casesSha256: digest(source), promptSha256: digest(SYSTEM_PROMPT), cases,
  }, root);
  const credentials = settings.dryRun ? {} : liveKeys();
  const config = { ...settings, scoringPolicy, runId: randomUUID(), started: new Date().toISOString(), node: process.version,
    data: settings.dryRun ? "MOCK ONLY - no evidence of LYRA quality" : "LIVE",
    commit: git(["rev-parse", "HEAD"]), dirty: !!git(["status", "--porcelain"]),
    casesSha256: digest(source), canonicalCasesSha256: frozen, promptSha256: digest(SYSTEM_PROMPT),
    systemPrompt: SYSTEM_PROMPT, estimate: estimate(settings.roles), cases };
  console.log(config.data, config.profile, "evals/runs/" + config.runId);
  printEstimate(config.estimate);
  const { write, append } = archive(join(root, "evals/runs"), config, Object.values(credentials));
  const mock = settings.dryRun ? mockTransport(cases, settings.faults) : null;
  const client = createClient({ config, append, mock, credentials });
  const evaluation = await evaluate(cases, client, config.seed, append);
  const summary = summarize(evaluation, client);
  // Includes normalized answers, evidence, votes, failures and all comparisons.
  summary.scoreSha256 = digest(JSON.stringify(evaluation));
  summary.finished = new Date().toISOString();
  summary.elapsedMs = Date.parse(summary.finished) - Date.parse(config.started);
  write("summary", summary);
  printSummary(summary);
  return { summary, runId: config.runId };
}

if (import.meta.main) {
  try {
    const { summary, local, failed } = await run(process.argv.slice(2));
    if (local && summary.cohorts) printSummary(summary);
    if (local ? failed : summary.stopped || summary.cohorts.all.incomplete.length) process.exitCode = 2;
  } catch (e) {
    if (e.kind === "runner") console.error("Stopped:", e.code);
    if (process.argv.includes("--local")) console.error("Local usage: npm run eval -- --profile local --local --judge-trial");
    console.error("Evaluation could not run. Check arguments, frozen cases, Git, output access and live environment if applicable.");
    console.error("Offline usage: npm run eval -- --dry-run [--faults] [--profile balanced] [--seed 42]");
    process.exitCode = 1;
  }
}
