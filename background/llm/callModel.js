// callModel: dispatch to the right adapter, POST, and retry when a model rejects a parameter.
// Up to 4 attempts. Rejected params and max-token caps are remembered in psModelCaps.

import { getProvider } from "../../shared/providers.js";
import { postJson, HttpError, redact } from "./http.js";
import { getCaps, markCap } from "./caps.js";
import * as openai from "./providers/openai.js";
import * as anthropic from "./providers/anthropic.js";
import * as gemini from "./providers/gemini.js";
import * as compat from "./providers/compat.js";

export const ADAPTERS = { openai, anthropic, gemini, compat };

const MAX_ATTEMPTS = 4;
const UNSUPPORTED_RE = /unsupported|not supported|does not support|only the default|invalid|unrecognized|not allowed|unknown/i;

/** Which of our optional params did the request actually send? */
function sentParams(body) {
  return {
    temperature: body.temperature !== undefined || body.generationConfig?.temperature !== undefined,
    reasoning_effort: body.reasoning_effort !== undefined || body.output_config !== undefined,
    response_format: body.response_format !== undefined || body.generationConfig?.responseMimeType !== undefined,
  };
}

const PARAM_NAMES = {
  temperature: /temperature/i,
  reasoning_effort: /reasoning[_ .]?effort|output_config|\beffort\b/i,
  response_format: /response_format|response_mime_type|responseMimeType|json mode|json_object/i,
};

const CAP_FOR = { temperature: "noTemperature", reasoning_effort: "noReasoningEffort", response_format: "noJson" };

/** Name the param a 400 rejected, if it is one we can drop. Exported for tests. */
export function rejectedParam(err, body) {
  const sent = sentParams(body);
  const up = err.upstream || {};
  const text = `${up.message || ""} ${err.message || ""}`;
  const code = String(up.code || "");
  if (sent.response_format && (code === "json_validate_failed" || /json_validate_failed/.test(text))) return "response_format";
  for (const param of Object.keys(PARAM_NAMES)) {
    if (!sent[param]) continue;
    if (up.param && PARAM_NAMES[param].test(String(up.param))) return param;
    if (PARAM_NAMES[param].test(text) && UNSUPPORTED_RE.test(text)) return param;
  }
  return null;
}

export function isMaxTokensError(err) {
  const text = `${err.upstream?.message || ""} ${err.message || ""}`;
  return /max_tokens|max_completion_tokens|maxOutputTokens|max output tokens|max tokens/i.test(text) &&
    /range|exceed|too large|maximum|less than or equal|invalid|must be|at most/i.test(text);
}

/**
 * Call a model. opts: {provider, model, temperature, reasoningEffort, system, user, json}.
 * env: {apiKey, limits:{maxTokens, reasoningMaxTokens}, timeoutMs}.
 */
export async function callModel(opts, env) {
  const cfg = getProvider(opts.provider);
  if (!cfg) throw new HttpError(400, "Unknown provider. Pick one in the Engine card.");
  const adapter = ADAPTERS[cfg.kind];
  const secrets = env.apiKey ? [env.apiKey] : [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const caps = await getCaps(opts.provider, opts.model);
    const req = adapter.buildRequest(opts, { provider: opts.provider, cfg, apiKey: env.apiKey, limits: env.limits, caps });
    let data;
    try {
      data = await postJson(req.url, { headers: req.headers, body: req.body, timeoutMs: env.timeoutMs, label: cfg.label, secrets });
    } catch (err) {
      if (err.status === 400 && attempt < MAX_ATTEMPTS) {
        const param = rejectedParam(err, req.body);
        if (param) {
          await markCap(opts.provider, opts.model, { [CAP_FOR[param]]: true });
          continue;
        }
        if (isMaxTokensError(err) && !caps.maxTokensCap) {
          await markCap(opts.provider, opts.model, { maxTokensCap: 4096 });
          continue;
        }
      }
      const explained = adapter.explain(err, { provider: opts.provider, model: opts.model });
      explained.message = redact(explained.message, secrets);
      throw explained;
    }
    const result = adapter.parse(data);
    if (result.truncated && !String(result.text || "").trim()) {
      throw new HttpError(422, `${cfg.label} hit its output limit before returning any text. Raise the max tokens in Settings > Advanced, or lower the reasoning effort.`);
    }
    return result;
  }
  throw new HttpError(400, `${cfg.label} kept rejecting the request. Try another model.`);
}
