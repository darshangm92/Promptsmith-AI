// EVL-01: one serial evaluation process. Intercept the real Forge POST before
// transport so a rejected parameter can never trigger a hidden settings change.
import { setTimeout as delay } from "node:timers/promises";
import { DEFAULT_SETTINGS, STORE } from "../../shared/constants.js";
import { getProvider } from "../../shared/providers.js";
import { parseModelJson } from "../../shared/result.js";
import { runOptimize } from "../../background/optimize.js";
import { ADAPTERS } from "../../background/llm/callModel.js";
import { redact } from "../../background/llm/http.js";
import { EvalFailure, verifyForge } from "../../shared/eval/protocol.js";
import { hasDuplicateKeys, normalizeAnswer } from "../../shared/eval/validation.js";
import { budget, maxInputBound, structuredJob } from "../../shared/eval/cost.js";

const transient = new Set(["availability", "timeout", "rate_limit"]);
const failure = code => new EvalFailure("provider", code);

// EVL-01: archive-only heuristics. Do not edit ordinary code or prose in flight.
export function scrub(text, secrets = []) {
  return redact(text, secrets)
    .replace(/(?:authorization|x-api-key|x-goog-api-key|api[_-]?key|access[_-]?token|password|cookie)\\?["']?\s*[:=]\s*\\?["']?(?:bearer\s+|basic\s+)?[^\s"'\\,}]+/gi, "[redacted]")
    .replace(/\b(?:bearer|basic)\s+\[redacted\]/gi, "[redacted]");
}

function httpFailure(status, data) {
  const detail = JSON.stringify(data);
  if ([401, 403].includes(status)) return "authentication";
  if (/context[_ -]?(length|window)|context.*exceed|too many input tokens|prompt is too long/i.test(detail)) return "context_window";
  if (status === 413 || /request too (?:large|big)|max[_ ](?:completion[_ ])?tokens|request.*exceeds.*(limit|capacity)/i.test(detail)) return "request_capacity";
  if (/insufficient_quota|billing_hard_limit|credit balance|exceeded your current quota/i.test(detail)) return "quota";
  if (status === 429) return "rate_limit";
  if ([408, 504].includes(status)) return "timeout";
  if ([500, 502, 503, 529].includes(status)) return "availability";
  return status === 404 ? "model_unavailable" : "request_rejected";
}

function readUsage(data, provider) {
  const u = data?.usage;
  if (!u) return null;
  const inputs = provider === "openai" ? [u.prompt_tokens] :
    [u.input_tokens, u.cache_read_input_tokens ?? 0, u.cache_creation_input_tokens ?? 0];
  const output = provider === "openai" ? u.completion_tokens : u.output_tokens;
  if (![...inputs, output].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
  const input = inputs.reduce((n, part) => n + part, 0);
  if (!Number.isSafeInteger(input)) return null;
  return { input, output, reasoning: u.completion_tokens_details?.reasoning_tokens ?? null };
}

function memoryChrome(role) {
  const entries = {
    [STORE.SETTINGS]: { provider: role.provider, model: role.model, reasoningEffort: role.reasoningEffort,
      advanced: { ...DEFAULT_SETTINGS.advanced, timeoutMs: role.timeoutMs,
        ...(role.provider === "ollama" ? { maxTokens: role.maxTokens } : {}) } },
    // Real credentials never enter the emulated extension or the replayable request.
    [STORE.KEYS]: role.provider === "ollama" ? {} : { [role.provider]: "unused" },
  };
  return { storage: {
    local: { get: async keys => Object.fromEntries([keys].flat().map(k => [k, entries[k]])) },
    session: { get: async () => ({}) },
  } };
}

function inspectForge(raw) {
  try {
    return parseModelJson(raw);
  } catch {
    try { JSON.parse(raw); } catch { throw new EvalFailure("product", "invalid_json"); }
    throw new EvalFailure("product", "schema_validation");
  }
}

// EVL-01 B1: one complete block only. No extraction, JSON repair or defaults.
export function structuredReply(text, event, validate) {
  const { normalized, fenced } = normalizeAnswer(text);
  if (fenced) event.formatViolations = ["outer_fence"];
  const json = fenced ? normalized : text;
  let value;
  try { value = JSON.parse(json); }
  catch { throw new EvalFailure("validation", "invalid_json"); }
  if (hasDuplicateKeys(json)) throw new EvalFailure("validation", "duplicate_json_keys");
  const corrections = validate(value);
  if (corrections?.length) event.corrections = corrections;
  return value;
}

// EVL-01: use the same provider adapters for the other jobs, with no optional
// server-side model substitution, automatic retries, or dynamic capability state.
function build(role, job, system, user) {
  const cfg = getProvider(role.provider);
  const req = ADAPTERS[cfg.kind].buildRequest({ ...role, system, user, json: job !== "answer" },
    { cfg, limits: { maxTokens: role.maxTokens, reasoningMaxTokens: role.maxTokens } });
  delete req.body.fallbacks;
  return req.body;
}

// EVL-01 B1: two retries shared by transient and malformed evaluator responses.
export function retryable(job, error) {
  const malformed = structuredJob(job) &&
    (error.kind === "validation" || (error.kind === "provider" &&
      ["invalid_json", "schema_validation", "empty_response"].includes(error.code)));
  return malformed || (error.kind === "provider" && transient.has(error.code));
}

// EVL-01: only replace the two globals while the shipping job is running.
export async function forge(context, event, role, post) {
  const { chrome, fetch } = globalThis;
  let cause;
  globalThis.chrome = memoryChrome(role);
  globalThis.fetch = async (url, init) => {
    try {
      if (url !== getProvider(role.provider).endpoint || init.method !== "POST") throw new EvalFailure("runner", "unexpected_endpoint");
      return await post(JSON.parse(init.body), context, event, role);
    } catch (err) {
      cause = err;
      throw err;
    }
  };
  try {
    const entry = await runOptimize(context.payload);
    event.normalized = entry.result;
    verifyForge(inspectForge(event.text), entry.result);
    return entry;
  } catch (err) {
    if (cause) throw cause;
    if (err instanceof EvalFailure) {
      if (err.kind === "validation") throw new EvalFailure("product", err.code);
      throw err;
    }
    if (err.status === 422) {
      const parsed = inspectForge(event.text);
      if (context.payload.pass === "answers" && parsed.status === "needs_input") {
        throw new EvalFailure("product", "repeated_questions");
      }
      throw new EvalFailure("product", "schema_validation");
    }
    throw err;
  } finally {
    if (chrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = chrome;
    globalThis.fetch = fetch;
  }
}

export function createClient({ config, append, mock, credentials, wait = delay }) {
  const { roles, dryRun, limitUsd, maxRetries } = config;
  const ledger = budget(limitUsd);
  const attempts = [];
  const secrets = Object.values(credentials);
  const network = dryRun ? null : globalThis.fetch;
  if (!dryRun && (!limitUsd || mock || Object.values(roles).some(r => !credentials[r.provider]))) {
    throw new Error("Live configuration required");
  }
  const removeSecrets = text => secrets.reduce((s, key) => s.replaceAll(key, "[redacted]"), text);
  let stop = null;

  async function transmit(body, context, attempt, role) {
    const cfg = getProvider(role.provider);
    if (dryRun) return mock({ ...context, attempt, body, role });
    const headers = ADAPTERS[cfg.kind].authHeaders(credentials[role.provider]);
    const response = await network(cfg.endpoint, {
      method: "POST", body: JSON.stringify(body), headers, redirect: "error", credentials: "omit",
      signal: AbortSignal.timeout(role.timeoutMs),
    });
    return { status: response.status, raw: await response.text(), retryAfter: response.headers.get("retry-after") };
  }

  async function post(body, context, event, role) {
    const { job } = context;
    if (event.request || body.model !== role.model || body.fallbacks ||
        (body.max_completion_tokens ?? body.max_tokens) !== role.maxTokens ||
        (body.reasoning_effort ?? body.output_config?.effort) !== role.reasoningEffort) {
      throw new EvalFailure("runner", "settings_drift");
    }
    event.request = body;
    // Bound by serialized UTF-8 bytes plus framing allowance. Reject large inputs
    // rather than entering a different price tier or truncating the prompt.
    const serialized = JSON.stringify(body);
    if (secrets.some(key => serialized.includes(key))) throw new EvalFailure("runner", "credential_in_request");
    const bound = Buffer.byteLength(serialized) + 1024;
    if (bound > maxInputBound) throw failure("request_capacity");
    const ticket = ledger.reserve(role, bound);
    if (!ticket) throw new EvalFailure("budget", "limit_reached");
    event.reservedUsd = ticket.maximumUsd;
    append("requests", { ...event });
    let result;
    try {
      result = await transmit(body, context, event.attempt, role);
    } catch (err) {
      if (dryRun) throw err;
      throw failure(["AbortError", "TimeoutError"].includes(err.name) ? "timeout" : "availability");
    }
    event.status = result.status;
    event.raw = removeSecrets(result.raw);
    const retryAfter = Number.isFinite(Number(result.retryAfter)) ? Number(result.retryAfter) * 1000 :
      Date.parse(result.retryAfter) - Date.now();
    if (Number.isFinite(retryAfter) && retryAfter > 0) event.retryAfterMs = retryAfter;
    let data;
    try { data = JSON.parse(event.raw); } catch { /* Keep a malformed transport response verbatim. */ }
    event.usage = readUsage(data, role.provider);
    if (event.usage) {
      const { input, output } = event.usage;
      event.estimatedUsd = (input * role.inputCeiling + output * role.output) / 1e6;
      if (input > bound || output > role.maxTokens) throw new EvalFailure("budget", "reservation_exceeded");
    }
    if (Number.isFinite(data?.usage?.cost_usd) && data.usage.cost_usd >= 0 && !dryRun) {
      event.reportedUsd = data.usage.cost_usd;
      if (event.reportedUsd > (event.estimatedUsd ?? event.reservedUsd)) {
        throw new EvalFailure("budget", "unexpected_price");
      }
    }
    if (result.status < 200 || result.status >= 300) {
      // Unknown usage is charged the full reservation, even on retries.
      if (event.usage) ticket.settle(event.usage);
      throw failure(httpFailure(result.status, data ?? event.raw));
    }
    if (data === undefined) throw failure("invalid_json");
    if (!data || typeof data !== "object") throw failure("schema_validation");
    if (data.model && data.model !== role.model) throw failure("model_mismatch");
    if ((Array.isArray(data.content) && data.content.some(block => block?.type === "fallback")) ||
        (Array.isArray(data.usage?.iterations) && data.usage.iterations.some(i => i?.type === "fallback_message"))) {
      throw failure("model_mismatch");
    }
    if (event.usage?.input > 0) ticket.settle(event.usage);
    const finish = data.stop_reason ?? data.choices?.[0]?.finish_reason;
    if (finish === "model_context_window_exceeded") throw failure("context_window");
    if (["refusal", "content_filter"].includes(finish) || data.choices?.[0]?.message?.refusal) throw failure("refusal");
    if (["length", "max_tokens"].includes(finish)) throw failure("truncated");
    if (finish !== (role.provider === "openai" ? "stop" : "end_turn")) throw failure("schema_validation");
    if (!data.model || (role.provider === "openai" ?
        typeof data.choices?.[0]?.message?.content !== "string" :
        !Array.isArray(data.content) || data.content.some(b => !b || (b.type === "text" && typeof b.text !== "string")))) {
      throw failure("schema_validation");
    }
    const parsed = ADAPTERS[getProvider(role.provider).kind].parse(data);
    if (typeof parsed.text !== "string" || !parsed.text.trim()) throw failure("empty_response");
    event.text = removeSecrets(parsed.text);
    if (job === "forge") {
      data.choices[0].message.content = event.text;
      return new Response(JSON.stringify(data), { status: 200 });
    }
    return event.text;
  }

  async function call(context, validate) {
    const { job, id, label } = context;
    if (stop) throw stop;
    const role = roles[job];
    for (let attempt = 1; ; attempt++) {
      const start = performance.now();
      const event = { seq: attempts.length + 1, id, job, label, attempt, usage: null, reportedUsd: null, estimatedUsd: null };
      if (attempt > 1) event.retryReason = attempts.at(-1).error;
      let retry = false;
      try {
        if (job === "forge") return await forge(context, event, role, post);
        const body = build(role, job, context.system, context.user);
        const text = await post(body, context, event, role);
        const value = job === "answer" ? text : structuredReply(text, event, validate);
        event.normalized = value;
        return value;
      } catch (err) {
        const error = err instanceof EvalFailure ? err : new EvalFailure("runner", "unexpected_error");
        event.error = { kind: error.kind, code: error.code };
        // EVL-01 B1: share the two retries across transport and malformed
        // evaluator replies. Never resample an answer or a valid judgment.
        retry = retryable(job, error) &&
          attempt <= maxRetries && (event.retryAfterMs ?? 0) <= 30000;
        if (["budget", "runner"].includes(error.kind) ||
            (!dryRun && ["authentication", "quota", "model_mismatch", "model_unavailable"].includes(error.code))) stop = error;
        if (!retry) throw error;
        event.retryMs = Math.max(1000 * 2 ** (attempt - 1), event.retryAfterMs ?? 0);
      } finally {
        event.latencyMs = Math.round(performance.now() - start);
        event.heldUsd = ledger.heldUsd;
        event.retry = retry;
        attempts.push(event);
        append("attempts", event);
      }
      if (!dryRun) await wait(event.retryMs);
    }
  }
  return { call, attempts, get stop() { return stop; }, get heldUsd() { return ledger.heldUsd; } };
}
