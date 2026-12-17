// EVL-01: no credentials or alternative transports on this path.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { judgeSystem, scoringPolicy } from "../../shared/eval/protocol.js";
import { judges, ollama, localRoles, origin, guard } from "./ollama.mjs";
import { openJournal, runPath, sha } from "./local-journal.mjs";
import { trial, rule, questions } from "./trial.mjs";
import { baseline, check, selectedJudge } from "./local-baseline.mjs";
import { maxRetries } from "../../shared/eval/cost.js";
import { SYSTEM_PROMPT } from "../../background/prompts/lyra.js";

export function localOptions(values) {
  const mode = values["judge-trial"] ? "trial" : values.baseline ? "baseline" : values.check ? "check" : null;
  guard(values.local && values.profile === "local" && !values.live && !values["dry-run"] &&
    !values.faults && values["limit-usd"] === undefined && /^\d{1,9}$/.test(values.seed ?? "20261216") &&
    [values["judge-trial"], values.baseline, values.check].filter(Boolean).length === 1 &&
    (mode === "baseline" ? !!values["trial-id"] : values["trial-id"] === undefined), "local_arguments");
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
  guard(settings.local === true && settings.profile === "local" && ["trial", "check", "baseline"].includes(mode),
    "local_arguments");
  const parent = join(root, "evals/runs");
  const host = hostOverride ?? ollama(undefined, loadEvidence(join(parent, settings.log)));
  const pins = await host.inspect();
  const items = questions(base.cases, seed);
  const sources = names => sha(names.map(f => readFileSync(join(root, f), "utf8").replaceAll("\r\n", "\n")));
  const calibration = { origin, pins, seed, rule, scoringPolicy, judgeSystem, itemsSha256: sha(items),
    roles: judges.map(model => localRoles(model, seed).judge),
    source: sources(["tools/eval/trial.mjs", "tools/eval/trial-pairs.mjs", "tools/eval/ollama.mjs",
      "tools/eval/local-call.mjs", "tools/eval/client.mjs", "shared/eval/protocol.js", "shared/eval/validation.js"]) };
  const config = { ...base, profile: "local", mode, calibration, data: "LOCAL " + mode,
    warmup: base.cases.find(c => c.split === "tune" && c.id === "dev-release-ids").roughPrompt,
    cases: base.cases.filter(c => mode === "baseline" || (c.split === "tune" &&
      (mode === "trial" || c.id === "arch-choose-store"))) };
  if (mode !== "trial") {
    const judge = mode === "baseline" ?
      await selectedJudge(parent, settings.trialId, calibration, items, base.casesSha256) : judges[0];
    const roles = localRoles(judge, seed);
    config.roles = mode === "baseline" ? roles : { forge: roles.forge, answer: roles.answer, questions: roles.questions };
    config.trialId = settings.trialId;
    config.systemPrompt = SYSTEM_PROMPT;
    config.maxRetries = maxRetries;
    config.source = sources(["tools/eval", "shared", "background"].flatMap(dir =>
      readdirSync(join(root, dir), { recursive: true }).filter(f => /\.m?js$/.test(f)).sort().map(f => join(dir, f))));
  }
  const journal = openJournal(parent, config, resume);
  console.log(config.data, "evals/runs/" + journal.runId);
  const session = { pins, host, journal, warmup: { prompt: config.warmup, save: journal.saveWarmup } };
  const pause = () => { session.paused = true; };
  process.on("SIGINT", pause);
  try {
    const summary = mode === "trial" ? await trial(session, items, seed) :
      mode === "check" ? await check(session, config.roles, config.cases[0]) : await baseline(session, config);
    guard(sha(await host.inspect()) === sha(pins), "digest_changed");
    journal.finish(summary);
    if (mode === "trial") {
      console.table(summary.scores);
      console.log("Selected judge", summary.winner ?? "none");
    } else if (mode === "check") console.log(summary.usage, summary.failures);
    return { runId: journal.runId, summary, local: true,
      failed: mode === "trial" ? !summary.winner : mode === "check" ? !!summary.failures.length :
        !!(summary.stopped || summary.cohorts.all.incomplete.length) };
  } finally {
    journal.close();
    process.off("SIGINT", pause);
  }
}
