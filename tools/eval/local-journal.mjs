// EVL-01: deterministic replay of durable, per-attempt inputs and outputs.
// No paid or dry-run archives can be resumed here.
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, linkSync, unlinkSync, existsSync, readdirSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { guard } from "./ollama.mjs";
import { EvalFailure } from "../../shared/eval/protocol.js";

export const sha = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const read = path => JSON.parse(readFileSync(path, "utf8"));

// EVL-01: publish complete records exclusively, including across racing resumes.
function save(path, value) {
  const temp = path + "." + randomUUID() + ".tmp";
  writeFileSync(temp, JSON.stringify(value) + "\n", { flush: true, flag: "wx", mode: 0o600 });
  linkSync(temp, path);
  unlinkSync(temp);
}

export function runPath(parent, id) {
  guard(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id), "invalid_run_id");
  return join(parent, id);
}

// EVL-01: one writer. A dead process may leave a lock and an unmatched send.
function acquire(path) {
  if (existsSync(path)) {
    const { pid } = read(path);
    guard(Number.isSafeInteger(pid) && pid > 0, "invalid_lock");
    try {
      process.kill(pid, 0);
      guard(false, "run_in_use");
    } catch (err) {
      if (err.code !== "ESRCH") throw err;
    }
    unlinkSync(path);
  }
  save(path, { pid: process.pid });
  return () => unlinkSync(path);
}

export function openJournal(parent, config, resume, readOnly = false) {
  const runId = resume ?? randomUUID();
  const dir = runPath(parent, runId);
  const file = name => join(dir, name + ".json");
  const manifest = { runId, ...config };
  if (!resume) {
    guard(!readOnly, "missing_trial");
    mkdirSync(parent, { recursive: true });
    mkdirSync(dir, { mode: 0o700 });
    save(file("config"), { ...manifest, started: new Date().toISOString() });
  }
  guard(!lstatSync(dir).isSymbolicLink(), "invalid_run_path");
  const { started, ...saved } = read(file("config"));
  guard(sha(saved) === sha(manifest), "resume_mismatch");
  guard(readOnly === existsSync(file("summary")), readOnly ? "missing_summary" : "already_complete");
  let previous = sha(saved);
  let cursor = 0;
  const entries = readdirSync(dir).filter(f => /^\d+\.json$/.test(f)).length;
  // Validate the entire chain before making any new request.
  const log = [];
  for (let i = 1; i <= entries; i++) {
    const { record, hash } = read(file(String(i)));
    guard(hash === sha([previous, record]), "journal_mismatch");
    guard(record.type !== "invalidated", "invalidated_run");
    previous = hash;
    log.push(record);
  }
  const close = readOnly ? () => {} : acquire(file("lock"));
  function append(type, data) {
    const record = { type, data };
    if (cursor < log.length) {
      guard(sha(log[cursor]) === sha(record), "replay_mismatch");
      cursor++;
      return;
    }
    guard(!readOnly, "incomplete_trial");
    const hash = sha([previous, record]);
    save(file(String(++cursor)), { record, hash });
    previous = hash;
  }
  async function exchange(request, prepare, generate) {
    if (cursor < log.length) {
      if (log[cursor].type === "context_skip") {
        append("context_skip", request);
        return { skipped: true };
      }
      append("request", request);
      if (cursor < log.length) {
        guard(log[cursor].type === "response", "replay_mismatch");
        return log[cursor++].data;
      }
      // A hard kill can leave the fate of one submitted call unknown. Never
      // submit it twice. Account for the missing response as a provider failure.
      const lost = { error: "interrupted", latencyMs: 0 };
      append("response", lost);
      return lost;
    }
    guard(!readOnly, "incomplete_trial");
    // EVL-01 B3: seal a deterministic preflight refusal without a send record.
    let context;
    try {
      context = await prepare();
    } catch (error) {
      if (!(error instanceof EvalFailure) || error.kind !== "provider" || error.code !== "context_capacity") throw error;
      append("context_skip", request);
      return { skipped: true };
    }
    append("request", request);
    const start = performance.now();
    const response = await generate();
    const result = { ...response, context, latencyMs: Math.round(performance.now() - start) };
    append("response", result);
    return result;
  }
  function finish(summary) {
    guard(cursor >= log.length, "unused_records");
    if (readOnly) {
      const { runId: id, started: start, finished, journalHash, ...result } = read(file("summary"));
      guard(id === runId && start === started && finished && journalHash === previous &&
        sha(result) === sha(summary), "trial_mismatch");
      return;
    }
    save(file("summary"), { runId, started, finished: new Date().toISOString(), ...summary, journalHash: previous });
  }
  return { runId, append, exchange, finish, close, get replaying() { return cursor < log.length; },
    saveWarmup: data => save(file("warmup-" + randomUUID()), data) };
}
