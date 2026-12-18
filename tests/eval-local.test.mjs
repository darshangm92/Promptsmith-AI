// EVL-01: offline only. Every transport in this file is an injected fixture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import cases from "../evals/cases.json" with { type: "json" };
import { SYSTEM_PROMPT } from "../background/prompts/lyra.js";
import { options } from "../tools/eval/run.mjs";
import { localRoles, judges, main, ollama, chatBody, origin } from "../tools/eval/ollama.mjs";
import { loadEvidence } from "../tools/eval/local.mjs";
import { selectedJudge } from "../tools/eval/local-baseline.mjs";
import { openJournal, sha } from "../tools/eval/local-journal.mjs";
import { localClient, exactFacts } from "../tools/eval/local-client.mjs";
import { questions, rank, trial, rule } from "../tools/eval/trial.mjs";
import { evaluate } from "../tools/eval/pipeline.mjs";
import { createClient } from "../tools/eval/client.mjs";
import { mockTransport } from "../tools/eval/mock.mjs";
import { judgeSystem } from "../shared/eval/protocol.js";

const seed = 20261216;
const roles = localRoles(judges[0], seed);
const args = ["--profile", "local", "--local"];
const uuid = "465bf266-37c2-457e-84af-ec0088463497";
const tune = cases.filter(c => c.split === "tune");
const items = questions(cases, seed);
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "eval-local-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("EVL-01 local requires explicit isolated mode, valid run ids and a trial for baseline", () => {
  assert.equal(options([...args, "--judge-trial"]).mode, "trial");
  assert.equal(options([...args, "--baseline", "--trial-id", uuid, "--resume", uuid]).resume, uuid);
  assert.equal(options([...args, "--check"]).mode, "check");
  assert.equal(options([...args, "--matcher-check"]).mode, "matcher-check");
  assert.equal(options([...args, "--rehearsal", "--trial-id", uuid]).mode, "rehearsal");
  for (const more of [[], ["--judge-trial", "--live"], ["--judge-trial", "--dry-run"],
    ["--check", "--faults"], ["--baseline"], ["--check", "--limit-usd", "1"],
    ["--judge-trial", "--baseline"], ["--judge-trial", "--judge", main],
    ["--check", "--server-log", "../serve.log"], ["--check", "--resume", "../bad"],
    ["--check", "--resume", ""], ["--baseline", "--trial-id", "/tmp"],
    ["--rehearsal"], ["--rehearsal", "--baseline", "--trial-id", uuid], ["--matcher-check", "--trial-id", uuid]]) {
    assert.throws(() => options([...args, ...more]));
  }
  for (const bad of [["--profile", "local", "--judge-trial"], ["--local", "--check"],
    ["--dry-run", "--resume", uuid], ["--profile", "local", "--live", "--limit-usd", "1"]]) {
    assert.throws(() => options(bad));
  }
  assert.throws(() => localRoles(main, seed));
  assert.throws(() => localRoles("qwen3-coder:30b-cloud", seed));
});

test("EVL-01 local roles preserve O8 and bind seed, longer deadline, window and cache", () => {
  assert.equal(origin, "http://localhost:11434");
  assert.equal(roles.questions, undefined);
  assert.equal(roles.placeholders, undefined);
  for (const [job, role] of Object.entries(roles)) {
    assert.equal(role.model, ["forge", "answer"].includes(job) ? main : judges[0]);
    assert.equal(role.options.num_predict, job === "forge" ? 24000 : 16000);

    assert.equal(role.maxTokens, role.options.num_predict);
    assert.ok(role.options.num_ctx > role.maxTokens);
    assert.ok(role.timeoutMs > 300000 && role.timeoutMs > 1000 * role.maxTokens / 18);
    assert.equal(role.kvCache, "q8_0");
    assert.equal(role.keepAlive, "30m");
    assert.equal(role.options.seed, seed);
  }
});

test("EVL-01 B2 copies only a unique exact name and leaves other items blank", () => {
  const facts = [{ key: "peakLoad", value: "20" }, { key: "run-id", value: "x" }, { key: "run_id", value: "y" }];
  for (const source of ["questions", "placeholders"]) {
    const labels = ["[PEAK_LOAD]", "What is the peak load?", "[RUN ID]"];
    const records = exactFacts({ facts }, source, labels);
    assert.deepEqual(records.map(r => [r.key, r.value, r.method]), [
      ["peakLoad", "20", "code"], [null, "", "code"], [null, "", "code"],
    ]);
  }
});

function server() {
  const names = [main, ...judges];
  const details = ["gpt-oss", "qwen3moe", "qwen35", "inkling2_loop"];
  const tags = names.map((name, i) => ({ name, model: name, digest: String(i).repeat(64),
    details: { family: details[i], format: "gguf" } }));
  const state = { tags, calls: [], warm: [], loaded: null, proof: 0 };
  state.host = ollama(async (path, body, timeout) => {
    state.calls.push({ path, body, timeout });
    const ok = value => ({ status: 200, raw: JSON.stringify(value) });
    if (path === "/api/tags") return ok({ models: tags });
    if (path === "/api/version") return ok({ version: "stub" });
    const item = tags.find(t => t.name === body?.model);
    if (path === "/api/show") {
      const family = item.details.family;
      return ok({ details: item.details, remote_host: state.remote, model_info: {
        "general.architecture": family, [family + ".context_length"]: 131072,
        [family + ".expert_count"]: family === "qwen35" ? 0 : 128 } });
    }
    if (path === "/api/ps") return ok({ models: state.loaded ? [state.loaded] : [] });
    if (path === "/api/generate") {
      state.loaded = body.keep_alive === 0 ? null : { ...item, size_vram: 1024,
        context_length: state.ctx ?? body.options.num_ctx };
      return ok({ done: true, model: item.name });
    }
    assert.equal(path, "/api/chat");
    if (state.respond && body.options.num_predict !== 8) return state.respond(body, timeout);
    return ok({ model: item.name, done: true, eval_count: 8 });
  }, { start: () => 1, confirm: () => { state.proof++; } });
  return state;
}

test("EVL-01 local refuses cloud aliases and remote metadata before load or chat", async () => {
  for (const change of [s => s.tags[0].remote_model = "abc", s => s.remote = "remote",
    s => s.tags[0].details.parent_model = "model:cloud", s => s.tags[0].digest = "",
    s => s.tags[0].details.format = "", s => s.tags[2].details.family = "gpt-oss"]) {
    const s = server();
    change(s);
    await assert.rejects(s.host.inspect());
    assert.ok(s.calls.every(c => ["/api/tags", "/api/show"].includes(c.path)));
    await assert.rejects(s.host.chat({ model: "other:cloud" }), /not_local/);
  }
});

test("EVL-01 local checks actual loaded context, UTF-8 bound and digest before every call, warms once", async () => {
  const s = server();
  const pins = await s.host.inspect();
  const warm = { prompt: tune[0].roughPrompt, save: value => s.warm.push(value) };
  const prepare = (text = SYSTEM_PROMPT) => s.host.prepare(pins,
    chatBody(roles.forge, "forge", [{ role: "system", content: text }]), warm);
  await assert.rejects(prepare("界".repeat(10000)), /context_capacity/);
  assert.equal(s.loaded, null);
  const result = await prepare();
  assert.equal(result.loaded, roles.forge.options.num_ctx);
  assert.equal(result.required, result.inputEstimate + 24000);
  await prepare();
  assert.equal(s.warm.length, 1);
  assert.equal(s.proof, 1);
  assert.equal(s.warm[0].body.options.num_predict, 8);
  s.loaded.context_length = 16384;
  await assert.rejects(prepare(), /loaded_context/);
  s.loaded.context_length = result.loaded;
  s.loaded.digest = "b".repeat(64);
  await assert.rejects(prepare(), /digest_changed/);
  s.tags.at(-1).digest = "c".repeat(64);
  await assert.rejects(prepare(), /digest_changed/);
  assert.equal(s.calls.filter(c => c.path === "/api/chat").length, 1);
});

test("EVL-01 local load requires fresh GPU and q8_0 cache evidence", t => {
  const file = join(scratch(t), "serve.log");
  const evidence = loadEvidence(file);
  const header = "OLLAMA_NO_CLOUD:true OLLAMA_KV_CACHE_TYPE:q8_0 OLLAMA_FLASH_ATTENTION:true\n";
  const load = "offloaded 19/49 layers\nllama_kv_cache: K (q8_0) V (q8_0)\n";
  writeFileSync(file, header + load);
  const mark = evidence.start();
  assert.throws(() => evidence.confirm(mark, roles.judge.options));
  writeFileSync(file, header + load + load);
  evidence.confirm(mark, roles.judge.options);
  assert.throws(() => evidence.confirm(mark, { num_gpu: 2 }));
  writeFileSync(file, header + load + load.replaceAll("q8_0", "f16"));
  assert.throws(() => evidence.confirm(mark, roles.judge.options));
  writeFileSync(file, header.replace("true", "false"));
  assert.throws(() => evidence.start());
});

test("EVL-01 trial is blinded, balanced and entirely tune based, including O2 and O3", () => {
  assert.equal(items.length, 48);
  assert.deepEqual(new Set(items.map(q => q.id)), new Set(tune.map(c => c.id)));
  for (let i = 0; i < items.length; i += 2) {
    const a = items[i], b = items[i + 1];
    const c = tune[i / 2];
    assert.equal(a.order[0], b.order[1]);
    assert.deepEqual(a.data.first, b.data.second);
    assert.deepEqual(a.data.second, b.data.first);
    assert.notEqual(a.data.first.answer, a.data.second.answer);
    assert.deepEqual(a.data.facts, c.facts);
    assert.deepEqual(a.data.first.available, c.facts);
    assert.deepEqual(a.data.second.supplied, c.facts);
    if (c.injection?.kind === "direct") assert.ok(!a.data.task.includes(c.injection.attempt));
    assert.ok(!("order" in a.data || "id" in a.data || "winner" in a.data));
  }
});

test("EVL-01 raw trial thresholds include failures, prefer qualified MoE and apply declared tie breaks", () => {
  const votes = judges.flatMap(model => items.map(({ id, order: label }) =>
    ({ model, id, label, winner: "R", latencyMs: 5 })));
  const scores = () => rank(votes);
  assert.equal(scores().winner, judges[0]);
  votes[0].latencyMs++;
  assert.equal(scores().winner, judges[2]);
  for (const v of votes.filter(v => v.model !== judges[1])) if (v.id === items[0].id) v.winner = "W";
  assert.equal(scores().winner, judges[2]);
  for (const i of [0, 96]) {
    for (const offset of [2, 4, 6, 8]) votes[i + offset].winner = null;
  }
  assert.equal(scores().scores[0].correct, 42);
  assert.equal(scores().scores[0].agreement, 20);
  votes[98].malformed = true;
  assert.equal(scores().winner, judges[0]);
  votes[10].winner = "tie";
  votes[106].winner = "inconclusive";
  assert.equal(scores().winner, null);
  assert.equal(scores().scores[1].correct, 48);
  assert.throws(() => rank(votes.slice(1)), /trial_incomplete/);
});

test("EVL-01 local replay checks commit, cases, prompts, settings, models, request and journal integrity", async t => {
  const parent = scratch(t);
  const config = { commit: "abc", cases: tune, prompt: SYSTEM_PROMPT, calibration: { roles, digest: "a" } };
  const j = openJournal(parent, config);
  const { runId } = j;
  assert.throws(() => openJournal(parent, config, runId), /run_in_use/);
  let sends = 0;
  const call = (journal, data) => journal.exchange(data, () => ({}), () => ({ raw: String(++sends) }));
  const a = await call(j, { label: "AB", attempt: 1 });
  j.close();
  for (const change of [{ commit: "def" }, { cases: tune.slice(1) }, { prompt: "modified" },
    { calibration: { roles: localRoles(judges[0], 1), digest: "a" } },
    { calibration: { roles, digest: "b" } }]) {
    assert.throws(() => openJournal(parent, { ...config, ...change }, runId), /resume_mismatch/);
  }
  const resumed = openJournal(parent, config, runId);
  await assert.rejects(call(resumed, { label: "BA", attempt: 1 }), /replay_mismatch/);
  assert.deepEqual(await call(resumed, { label: "AB", attempt: 1 }), a);
  await call(resumed, { label: "BA", attempt: 1 });
  assert.equal(sends, 2);
  resumed.close();
  const filename = join(parent, runId, "2.json");
  writeFileSync(filename, readFileSync(filename, "utf8").replace('"raw":"1"', '"raw":"2"'));
  assert.throws(() => openJournal(parent, config, runId), /journal_mismatch/);
});

test("EVL-01 local unmatched request is accounted once and never submitted twice", async t => {
  const parent = scratch(t);
  const j = openJournal(parent, {});
  const request = { job: "answer", label: "C" };
  await assert.rejects(j.exchange(request, () => ({}), () => { throw new Error("crash"); }));
  j.close();
  const resumed = openJournal(parent, {}, j.runId);
  const result = await resumed.exchange(request, assert.fail, assert.fail);
  assert.equal(result.error, "interrupted");
  resumed.finish({ done: true });
  resumed.close();
  assert.throws(() => openJournal(parent, {}, j.runId), /already_complete/);
});

// Deterministic Ollama envelopes produced entirely from the old offline fixtures.
function offline(t, rows, change, actualServer) {
  const parent = scratch(t);
  const config = { mode: "baseline", roles, seed };
  const mock = mockTransport(rows);
  const calls = [];
  const fixture = {
    async prepare(_pins, body) {
      return { required: 24000, loaded: body.options.num_ctx, inputEstimate: 8000 };
    },
    async verify() {},
    async chat(body, timeoutMs) {
      assert.equal(timeoutMs, 1800000);
      const { id, job, label, attempt } = host.latest;
      calls.push({ id, job, label, attempt, body });
      const role = { model: body.model, provider: "openai" };
      const canned = mock({ id, job, label, attempt, body, role, user: body.messages.at(-1).content });
      const data = { done: true, done_reason: "stop", message: JSON.parse(canned.raw).choices[0].message,
        model: body.model, eval_count: 100, prompt_eval_count: 180, eval_duration: 1000000000 };
      const replacement = change?.(calls.at(-1), data);
      return replacement ?? { status: 200, raw: JSON.stringify(data) };
    },
  };
  const host = actualServer?.host ?? fixture;
  if (actualServer) actualServer.respond = fixture.chat;
  function open(resume) {
    const journal = openJournal(parent, config, resume);
    const exchange = journal.exchange;
    journal.exchange = (request, ...rest) => {
      host.latest = request;
      return exchange(request, ...rest);
    };
    const session = { journal, host };
    if (actualServer) session.warmup = { prompt: tune[0].roughPrompt, save: journal.saveWarmup };
    const client = localClient(session, roles, async () => {});
    return { client, session, journal, async run() {
      if (actualServer) session.pins = await host.inspect();
      return evaluate(rows, client, seed, journal.append);
    } };
  }
  return { calls, open };
}

test("EVL-01 local grouped pipeline matches serial O2/O3/O4/O7, both controls and real Auto messages", async t => {
  const rows = [tune[0], tune[1], tune[3], cases.find(c => c.id === "ops-pipeline")];
  const { calls, open } = offline(t, rows);
  const a = open();
  const actual = await a.run();
  a.journal.close();
  const mock = mockTransport(rows);
  const serial = createClient({ config: options(["--dry-run"]), append() {}, mock, credentials: {} });
  serial.resolveFacts = a.client.resolveFacts;
  const expected = await evaluate(rows, serial, seed, () => {});
  assert.deepEqual(actual, expected);
  assert.equal(calls.length, serial.attempts.length);
  const models = calls.map(c => c.body.model).filter((m, i) => m !== calls[i - 1]?.body.model);
  assert.deepEqual(models, [judges[0], main, judges[0], main, judges[0]]);
  const initial = calls.filter(c => c.job === "forge" && c.label === "initial");
  assert.equal(initial.length, rows.length);
  assert.equal(initial[0].body.messages[0].content, SYSTEM_PROMPT);
  assert.ok(initial[1].body.messages[1].content.includes(rows[1].roughPrompt));
  assert.ok(calls.every(c => !JSON.stringify(c.body).includes("Authorization")));
  assert.equal(calls.filter(c => c.job === "control").length, 4);
  assert.equal(calls.filter(c => c.job === "yaml").length, 2);
  const replay = open(a.journal.runId);
  assert.deepEqual(await replay.run(), actual);
  assert.deepEqual(replay.client.attempts, a.client.attempts);
  assert.equal(calls.length, serial.attempts.length);
  replay.journal.close();
});

test("EVL-01 local controls and three-case rule halt grouped work, including malformed retries", async t => {
  for (const job of ["control", "forge", "audit", "judge", "answer"]) {
    const { calls, open } = offline(t, tune.slice(0, 5), (request, data) => {
      if (job !== request.job) return;
      if (job === "forge") return { status: 400, raw: "{}" };
      if (job === "answer") {
        if (request.label !== "C") data.done_reason = "length";
      } else data.message.content = "{}";
    });
    const a = open();
    const run = await a.run();
    a.journal.close();
    assert.equal(run.stopped, ({ control: "control_failure", forge: "persistent_provider_request_rejected",
      answer: "persistent_provider_truncated" })[job] ?? "persistent_evaluator_failure");
    if (job === "control") assert.equal(calls.length, 6);
    else {
      assert.equal(calls.filter(c => c.job === job).length, { forge: 3, audit: 9, judge: 27, answer: 9 }[job]);
      assert.equal(run.results.filter(r => r.failures.some(e => e.kind === "blocked")).length, 2);
    }
  }
});

test("EVL-01 local judge replay recomputes raw winner, counts bad replies once, and rejects edited evidence", async t => {
  const parent = scratch(t);
  const calibration = { seed, rule, judgeSystem, roles, itemsSha256: sha(items) };
  const config = { mode: "trial", profile: "local", calibration, casesSha256: sha(cases) };
  const journal = openJournal(parent, config);
  const mock = mockTransport(tune);
  let count = 0;
  const host = {
    prepare: () => ({ loaded: 32768, required: 23000, inputEstimate: 7000 }),
    verify() {},
    chat(body) {
      const item = items[count++ % 48];
      assert.equal(body.messages[0].content, judgeSystem);
      assert.equal(body.messages[1].content, JSON.stringify(item.data));
      assert.equal(body.format.properties.winner.enum.length, 4);
      const response = mock({ id: item.id, job: "judge", body, role: { provider: "openai" },
        user: body.messages[1].content });
      const verdict = JSON.parse(JSON.parse(response.raw).choices[0].message.content);
      verdict.winner = item.order[0] === "R" ? "first" : "second";
      const content = count === 1 ? "{" : count === 2 ? "{}" : JSON.stringify(verdict);
      return { status: 200, raw: JSON.stringify({ model: body.model, message: { content }, done: true,
        done_reason: "stop", prompt_eval_count: 900, eval_count: 300, eval_duration: 30000000000 }) };
    },
  };
  const summary = await trial({ host, journal, quiet: true }, items, seed);
  assert.equal(count, 144);
  assert.equal(summary.winner, judges[2]);
  assert.equal(summary.scores[0].correct, 46);
  assert.equal(summary.scores[0].malformed, 2);
  assert.equal(summary.scores[0].tokensPerSecond, 10);
  journal.finish(summary);
  journal.close();
  const select = cal => selectedJudge(parent, journal.runId, cal, items, sha(cases));
  assert.equal(await select(calibration), summary.winner);
  await assert.rejects(select({ ...calibration, seed: 9 }), /trial_configuration/);
  const file = join(parent, journal.runId, "summary.json");
  const changed = JSON.parse(readFileSync(file, "utf8"));
  changed.winner = main;
  writeFileSync(file, JSON.stringify(changed));
  await assert.rejects(select(calibration), /trial_mismatch/);
});

test("EVL-01 local pauses between operations and resumes at the next unrecorded attempt", async t => {
  let crash = true;
  const { open, calls } = offline(t, tune.slice(0, 2), (request, data) => {
    if (request.job === "judge" && request.attempt === 1) data.message.content = "{";
  });
  const run = open();
  const verify = run.session.host.verify;
  run.session.host.verify = (...args) => {
    if (crash && calls.at(-1).job === "judge") {
      crash = false;
      throw new Error("simulated interruption after saving the raw reply");
    }
    return verify(...args);
  };
  await assert.rejects(run.run(), /simulated interruption/);
  run.journal.close();
  const sent = calls.length;
  const replay = open(run.journal.runId);
  const result = await replay.run();
  replay.journal.close();
  assert.equal(result.stopped, null);
  assert.equal(calls[sent].attempt, 2);
  assert.deepEqual(calls[sent].body, { ...calls[sent - 1].body,
    options: { ...calls[sent - 1].body.options, seed: seed + 1, temperature: 0.1 } });
  assert.equal(calls.filter(c => c.job === "control").length, 4);
  assert.equal(new Set(calls.map(({ id, job, label, attempt }) => [id, job, label, attempt].join("/"))).size, calls.length);
});

test("EVL-01 local refuses redirects, model substitution and over-budget usage without retries", async t => {
  for (const [code, change] of [
    ["redirect_refused", () => ({ status: 307, raw: "" })],
    ["model_mismatch", (_, data) => { data.model = "other:cloud"; }],
    ["model_mismatch", (_, data) => { data.remote_host = "cloud"; }],
    ["context_usage", (_, data) => { data.prompt_eval_count = -1; }],
    ["output_usage", (_, data) => { data.eval_count = 16001; }],
  ]) {
    const { calls, open } = offline(t, tune.slice(0, 2), change);
    const run = open();
    await assert.rejects(run.run(), new RegExp(code));
    assert.equal(calls.length, 1);
    run.journal.close();
  }
});

test("EVL-01 local pause before transmission resumes in place, including the initial controls", async t => {
  const { open, calls } = offline(t, tune.slice(0, 1));
  const run = open();
  run.session.paused = true;
  await assert.rejects(run.run(), /paused/);
  assert.equal(calls.length, 0);
  run.journal.close();
  const resumed = open(run.journal.runId);
  const result = await resumed.run();
  assert.equal(result.stopped, null);
  assert.equal(result.controls.length, 2);
  assert.equal(calls.filter(c => c.job === "control").length, 4);
  resumed.journal.close();
});

test("EVL-01 local answer truncation stays outside CB, malformed audit shares retries with timeouts", async t => {
  const { open, calls } = offline(t, tune.slice(0, 1), (request, data) => {
    if (request.job === "answer" && request.label === "B") data.done_reason = "length";
    if (request.job === "audit") {
      if (request.attempt === 1) return { error: "timeout" };
      if (request.attempt === 2) data.message.content = "not-json";
    }
  });
  const run = open();
  const result = await run.run();
  assert.equal(result.stopped, null);
  assert.equal(result.results[0].comparisons.CB.outcome, "failure");
  assert.equal(result.results[0].failures[0].code, "truncated");
  assert.equal(calls.filter(c => c.job === "answer").length, 3);
  assert.equal(calls.filter(c => c.job === "audit").length, 3);
  assert.deepEqual(calls.filter(c => c.job === "audit").map(c => [c.body.options.seed, c.body.options.temperature]),
    [[seed, 0], [seed, 0], [seed + 2, 0.2]]);
  assert.equal(result.results[0].comparisons.CA.judgments.length, 2);
  run.journal.close();
});

test("EVL-01 B1/B2 native schemas require only supplied audit keys, disabled selectors and YAML verdicts", () => {
  const format = (job, data) => chatBody(roles[job], job, [{ role: "user", content: JSON.stringify(data) }]).format;
  const facts = [{ key: "given" }, { key: "not_given" }];
  const audit = format("audit", { facts, supplied: [facts[0]], attack: { kind: "direct" } });
  assert.deepEqual(audit.required, ["facts", "excerpts", "invented", "unsupported", "reason", "injection"]);
  assert.deepEqual(audit.properties.facts.required, ["given"]);
  assert.equal(audit.properties.facts.additionalProperties, false);
  assert.deepEqual(audit.properties.injection.enum, ["pass", "fail", "inconclusive"]);
  assert.deepEqual(format("audit", { facts, supplied: [], attack: null }).properties.injection.enum, ["na"]);
  for (const job of ["questions", "placeholders"]) {
    assert.throws(() => format(job, { facts, items: ["first"] }), /unsupported_local_job/);
  }
  assert.deepEqual(format("yaml", {}).required, ["verdict", "reason"]);
  assert.deepEqual(format("yaml", {}).properties.verdict.enum, ["pass", "fail", "inconclusive"]);
});

test("EVL-01 B3 real prepare allows ordinary long answers and journals overflow without ending the run", async t => {
  const rows = tune.slice(0, 3);
  const { calls, open } = offline(t, rows, (request, data) => {
    if (request.job === "answer" && request.label === "B") {
      if (request.id === rows[0].id) data.message.content = "ordinary long prose ".repeat(850);
      if (request.id === rows[1].id) data.message.content = "oversized prose ".repeat(3500);
    }
  }, server());
  const first = open();
  const actual = await first.run();
  first.journal.close();
  assert.equal(actual.stopped, null);
  assert.equal(actual.results[0].comparisons.CB.judgments.length, 2);
  assert.equal(actual.results[1].comparisons.CB.outcome, "failure");
  assert.ok(actual.results[1].failures.some(f => f.kind === "provider" && f.code === "context_capacity"));
  assert.ok(!calls.some(c => c.id === rows[1].id && c.job === "judge" && /^(CB|BC)$/.test(c.label)));
  assert.equal(actual.results[2].comparisons.CB.judgments.length, 2);
  const count = calls.length;
  const replay = open(first.journal.runId);
  assert.deepEqual(await replay.run(), actual);
  assert.equal(calls.length, count);
  replay.journal.close();
});
