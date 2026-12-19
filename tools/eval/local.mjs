// EVL-01: no credentials or alternative transports on this path.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { judgeSystem, scoringPolicy } from "../../shared/eval/protocol.js";
import { judges, ollama, localRoles, origin, guard } from "./ollama.mjs";
import { openJournal, runPath, sha } from "./local-journal.mjs";
import { trial, rule, questions } from "./trial.mjs";
import { baseline, check, selectedJudge, normalizePins } from "./local-baseline.mjs";
import { matcherCheck, matcherPlan, rehearsalItems } from "./matcher-check.mjs";
import { maxRetries } from "../../shared/eval/cost.js";
import { SYSTEM_PROMPT } from "../../background/prompts/lyra.js";

export function localOptions(values) {
  const modes = ["judge-trial", "baseline", "check", "matcher-check", "rehearsal"].filter(key => values[key]);
  const mode = modes[0] === "judge-trial" ? "trial" : modes[0];
  guard(values.local && values.profile === "local" && !values.live && !values["dry-run"] &&
    !values.faults && values["limit-usd"] === undefined && /^\d{1,9}$/.test(values.seed ?? "20261216") &&
    modes.length === 1 &&
    (["baseline", "rehearsal"].includes(mode) ? !!values["trial-id"] : values["trial-id"] === undefined), "local_arguments");
  for (const field of ["resume", "trial-id"]) if (Object.hasOwn(values, field)) runPath(".", values[field]);
  const log = values["server-log"] ?? "ollama/serve.log";
  guard(/^[a-zA-Z0-9_-]+\/serve\.log$/.test(log), "invalid_server_log");
  return { profile: "local", local: true, mode, seed: Number(values.seed ?? "20261216"), log,
    resume: values.resume, trialId: values["trial-id"] };
}

// EVL-01: /api/ps reports context but not KV precision. Verify the new
// llama-server load in a dedicated local log, never copy the server environment.
export function loadEvidence(file) {
  return {
    start() {
      const log = readFileSync(file, "utf8");
      guard(log.includes("OLLAMA_NO_CLOUD:true") && log.includes("OLLAMA_KV_CACHE_TYPE:q8_0") &&
        log.includes("OLLAMA_FLASH_ATTENTION:true"), "server_settings");
      return log.length;
    },
    confirm(mark, options) {
      const lines = readFileSync(file, "utf8").slice(mark);
      guard(lines.includes("offloaded " + options.num_gpu + "/") &&
        /llama_kv_cache:.*K \(q8_0\).*V \(q8_0\)/.test(lines), "load_settings");
    },
  };
}

export async function runLocal(settings, base, root, hostOverride) {
  const { seed, mode, resume } = settings;
  guard(settings.local === true && settings.profile === "local" &&
    ["trial", "check", "baseline", "matcher-check", "rehearsal"].includes(mode),
    "local_arguments");
  const parent = join(root, "evals/runs");
  const host = hostOverride ?? ollama(undefined, loadEvidence(join(parent, settings.log)));
  const pins = normalizePins(await host.inspect());
  const items = questions(base.cases, seed);
  const sources = names => sha(names.map(f => readFileSync(join(root, f), "utf8").replaceAll("\r\n", "\n")));
  const calibration = { origin, pins, seed, rule, scoringPolicy, judgeSystem, itemsSha256: sha(items),
    roles: judges.map(model => localRoles(model, seed).judge),
    source: sources(["tools/eval/trial.mjs", "tools/eval/trial-pairs.mjs", "tools/eval/ollama.mjs",
      "tools/eval/local-call.mjs", "tools/eval/client.mjs", "shared/eval/protocol.js", "shared/eval/validation.js"]) };
  const tune = base.cases.filter(c => c.split === "tune");
  const cases = {
    baseline: base.cases, trial: tune, rehearsal: tune.slice(0, 8),
    check: tune.filter(c => c.id === "arch-choose-store"),
    "matcher-check": tune.filter(c => [...matcherPlan.probes, ...rehearsalItems].some(p => p.id === c.id)),
  }[mode];
  const config = { ...base, profile: "local", mode, calibration, data: "LOCAL " + mode,
    warmup: tune.find(c => c.id === "dev-release-ids").roughPrompt, cases };
  if (mode === "matcher-check") {
    config.matcherPlan = matcherPlan;
    config.rehearsalItems = rehearsalItems;
  }
  if (mode !== "trial") {
    const judge = ["baseline", "rehearsal"].includes(mode) ?
      await selectedJudge(parent, settings.trialId, calibration, items, base.casesSha256) : judges[0];
    if (mode === "rehearsal") guard(judge === judges[0], "rehearsal_judge");
    const roles = localRoles(judge, seed);
    config.roles = roles;
    config.trialId = settings.trialId;
    config.systemPrompt = SYSTEM_PROMPT;
    config.maxRetries = maxRetries;
    config.source = sources(["tools/eval", "shared", "background"].flatMap(dir =>
      readdirSync(join(root, dir), { recursive: true }).filter(f => /\.m?js$/.test(f)).sort().map(f => join(dir, f))));
  }
  const journal = openJournal(parent, config, resume);
  console.log(config.data, "evals/runs/" + journal.runId);
  const session = { pins, host, journal, quiet: true, warmup: { prompt: config.warmup, save: journal.saveWarmup } };
  const pause = () => { session.paused = true; };
  process.on("SIGINT", pause);
  try {
    const summary = mode === "trial" ? await trial(session, items, seed) :
      mode === "check" ? await check(session, config.roles, config.cases[0]) :
      mode === "matcher-check" ? matcherCheck(config) : await baseline(session, config);
    guard(sha(normalizePins(await host.inspect())) === sha(pins), "digest_changed");
    journal.finish(summary);
    if (mode === "trial") {
      console.log(JSON.stringify({ runId: journal.runId, winner: summary.winner, scores: summary.scores }));
    } else if (mode === "check") console.log(summary.usage, summary.failures);
    else if (mode === "matcher-check" || mode === "rehearsal") console.log(JSON.stringify({ runId: journal.runId, ...summary }));
    return { runId: journal.runId, summary, local: true,
      failed: mode === "trial" ? !summary.winner : mode === "check" ? !!summary.failures.length :
        mode === "matcher-check" ? !summary.passed : mode === "rehearsal" ?
          !!(summary.stopped || summary.comparisonsCB !== cases.length) :
          !!(summary.stopped || summary.cohorts.all.incomplete.length) };
  } finally {
    journal.close();
    process.off("SIGINT", pause);
  }
}
