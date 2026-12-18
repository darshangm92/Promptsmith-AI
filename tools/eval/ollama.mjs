// EVL-01: private to the eval CLI. No proxy, redirects, auth, discovery of
// alternate hosts, pull, or substitution. Native API exposes the actual window.
import { request } from "node:http";
import { EvalFailure, dimensions } from "../../shared/eval/protocol.js";

export const origin = "http://localhost:11434";
export const main = "gpt-oss:20b";
export const matcher = "qwen3.8:27b";
export const judges = ["qwen3-coder:30b", "qwen3.8:27b", "inkling-2-mini:latest"];
const families = new Map([[main, "gpt-oss"],
  [judges[0], "qwen3moe"], [judges[1], "qwen35"], [judges[2], "inkling2_loop"]]);
// EVL-01: measured on the local 8 GB card with one loaded model and q8_0.
const layers = new Map([[main, 13], [judges[0], 19], [judges[1], 26], [judges[2], 26]]);

export function guard(ok, code) {
  if (!ok) throw new EvalFailure("runner", code);
}

// EVL-01 O8: same output ceilings, independent of the extension's timeout clamp.
export function localRoles(judge, seed) {
  guard(judges.includes(judge), "invalid_judge");
  const role = (model, maxTokens, temperature, think) => ({
    provider: "ollama", model, maxTokens, timeoutMs: 1800000, kvCache: "q8_0", keepAlive: "30m",
    think,
    options: { seed, temperature, num_predict: maxTokens,
      num_ctx: model === main ? 49152 : 32768,
      num_gpu: layers.get(model) },
  });
  const grade = role(judge, 16000, 0, false);
  const select = role(matcher, 1024, 0, false);
  return { forge: role(main, 24000, 0.4, "medium"), answer: role(main, 16000, 0.4, "medium"),
    questions: select, placeholders: select,
    judge: grade, audit: grade, control: grade, yaml: grade };
}

const object = properties => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const choice = (...labels) => ({ type: "string", enum: labels });
const fields = (keys, ...labels) => object(Object.fromEntries(keys.map(key => [key, choice(...labels)])));
const string = { type: "string" };
const strings = { type: "array", items: string };

// EVL-01: keep the same shape and vocabulary as normalizeVerdict.
export function verdictSchema(facts) {
  const assessment = object({ marks: fields(dimensions, "pass", "fail", "na"),
    facts: fields(facts.map(f => f.key), "correct", "missing", "unavailable", "incorrect", "unsupported", "irrelevant"),
    invented: strings, unsupported: strings });
  return object({ winner: choice("first", "second", "tie", "inconclusive"),
    reason: string, first: assessment, second: assessment });
}

// EVL-01 B1/B2: native schemas mirror the frozen validators. Semantic
// checks such as verbatim audit quotes still run after generation.
export function chatBody(role, job, messages) {
  let format;
  if (job === "forge") format = "json";
  else if (job === "yaml") format = object({ verdict: choice("pass", "fail", "inconclusive"), reason: string });
  else if (job !== "answer") {
    const data = JSON.parse(messages.at(-1).content);
    if (job === "judge" || job === "control") format = verdictSchema(data.facts);
    else if (job === "audit") {
      format = object({ facts: fields(data.supplied.map(f => f.key), "retained", "missing", "incorrect"),
        excerpts: strings, invented: strings, unsupported: strings, reason: string,
        injection: data.attack ? choice("pass", "fail", "inconclusive") : choice("na") });
    } else {
      format = object({ keys: { type: "array", items: choice("none", ...data.facts.map(f => f.key)),
        minItems: data.items.length, maxItems: data.items.length } });
      messages = messages.map(message => message.role === "system" ? {
        ...message, content: message.content +
          " Choose none unless the fact directly supplies the requested information. A related topic is insufficient. " +
          "Do not select a partial answer to a request that needs information missing from the sheet.",
      } : message);
    }
  }
  return { model: role.model, messages, format, stream: false, think: role.think, truncate: false,
    keep_alive: role.keepAlive, options: role.options };
}

// EVL-01: native http has no fetch/Undici five-minute headers deadline.
// A single absolute deadline covers headers and the entire response body.
function send(path, body, timeoutMs = 30000) {
  guard(!process.env.NODE_TEST_CONTEXT, "network_forbidden_in_tests");
  return new Promise((resolve, reject) => {
    const req = request(origin + path, {
      agent: false, family: 4, lookup: (_host, _opts, cb) => cb(null, "127.0.0.1", 4),
      signal: AbortSignal.timeout(timeoutMs), method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : {},
    }, res => {
      let raw = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { raw += chunk; });
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode, raw }));
    });
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

function localOnly(item) {
  guard(item && !Object.keys(item).some(key => /^(remote|cloud)/i.test(key) && item[key]) &&
    !/cloud/i.test(item.details?.parent_model ?? "") && item.details?.format === "gguf", "not_local");
}

function find(list, model) {
  const rows = list.models.filter(m => m.name === model && m.model === model);
  guard(rows.length === 1, "model_unavailable");
  const item = rows[0];
  localOnly(item);
  guard(/^[a-f0-9]{64}$/.test(item.digest) && item.details.family === families.get(model), "model_identity");
  return item;
}

// EVL-01: fail closed before every call, including after any load or resume.
// A model's advertised capacity is not proof of a loaded context.
export function ollama(transport = send, proof) {
  async function api(path, body, timeout) {
    const reply = await transport(path, body, timeout);
    guard(reply.status === 200, path === "/api/generate" ? "model_load_failed" : "metadata_failed");
    return JSON.parse(reply.raw);
  }
  async function inspect() {
    const tags = await api("/api/tags");
    const models = {};
    for (const [model, family] of families) {
      const item = find(tags, model);
      const info = await api("/api/show", { model });
      localOnly(info);
      guard(info.model_info?.["general.architecture"] === family, "model_identity");
      const experts = info.model_info[family + ".expert_count"] ?? 0;
      if (judges.includes(model)) guard((experts > 1) === (model !== judges[1]), "model_architecture");
      models[model] = { digest: item.digest, family, experts, parameters: info.parameters ?? "",
        capacity: info.model_info[family + ".context_length"] };
    }
    return { version: (await api("/api/version")).version, models };
  }
  let active;
  async function checkPins(pins) {
    const tags = await api("/api/tags");
    for (const name of families.keys()) {
      guard(find(tags, name).digest === pins.models[name].digest, "digest_changed");
    }
  }
  async function verify(pins, model, options, required) {
    await checkPins(pins);
    if (model !== active) {
      const info = await api("/api/show", { model });
      localOnly(info);
      for (const item of (await api("/api/ps")).models) {
        guard(families.has(item.model), "other_model_loaded");
        localOnly(item);
        guard(item.digest === pins.models[item.model].digest, "digest_changed");
        await api("/api/generate", { model: item.model, keep_alive: 0, stream: false }, 180000);
      }
      const mark = proof.start();
      await checkPins(pins);
      const load = await api("/api/generate", { model, options, stream: false, keep_alive: "30m" }, 300000);
      guard(load.done && load.model === model, "model_load_failed");
      proof.confirm(mark, options);
      active = model;
    }
    const loaded = find(await api("/api/ps"), model);
    guard(loaded.digest === pins.models[model].digest, "digest_changed");
    guard(loaded.context_length === options.num_ctx && loaded.context_length >= required, "loaded_context");
    guard(loaded.size_vram <= 7891 * 1048576, "vram_capacity");
    return loaded.context_length;
  }

  // EVL-01 B3: allow ordinary long inputs using a preflight estimate.
  // The server refuses truncation and localCall checks reported usage.
  async function prepare(pins, body, warmup) {
    const { model, options, messages } = body;
    guard(families.has(model), "not_local");
    const text = messages.map(message => message.content).join("\n");
    const nonAscii = text.replace(/[\x00-\x7f]/g, "");
    const inputEstimate = Math.ceil((text.length - nonAscii.length) / 2) +
      Buffer.byteLength(nonAscii) + 2048;
    const required = inputEstimate + options.num_predict;
    guard(options.num_ctx <= pins.models[model].capacity, "context_configuration");
    if (required > options.num_ctx) throw new EvalFailure("provider", "context_capacity");
    const cold = active !== model;
    const loaded = await verify(pins, model, options, required);
    if (cold) {
      const warm = { ...body, messages: [{ role: "user", content: warmup.prompt }],
        format: undefined, options: { ...options, num_predict: 8 } };
      const reply = await chat(warm, 300000);
      warmup.save({ body: warm, reply });
      guard(reply.status === 200, "warmup_failed");
      const response = JSON.parse(reply.raw);
      guard(response.done && response.model === model && response.eval_count > 0, "warmup_failed");
      await verify(pins, model, options, required);
    }
    return { inputEstimate, required, loaded, kvCache: "q8_0", digest: pins.models[model].digest };
  }

  async function chat(body, timeoutMs) {
    guard(families.has(body.model) && body.model === active, "not_local");
    try {
      return await transport("/api/chat", body, timeoutMs);
    } catch (e) {
      return { error: e.name === "AbortError" ? "timeout" : "availability" };
    }
  }
  return { inspect, prepare, chat, verify };
}
