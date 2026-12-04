// Anthropic Messages adapter. Current Claude models think adaptively and reject sampling parameters,
// so they get output_config.effort and the reasoning budget instead of temperature.

import { isCurrentClaude, claudeTakesFallback } from "../../../shared/providers.js";
import { HttpError } from "../http.js";

export function authHeaders(apiKey) {
  return {
    "Content-Type": "application/json",
    "x-api-key": apiKey,
    "anthropic-version": "2023-06-01",
    "anthropic-dangerous-direct-browser-access": "true",
  };
}

export function buildRequest(opts, ctx) {
  const { model, temperature, reasoningEffort, system, user } = opts;
  const { cfg, apiKey, limits, caps = {} } = ctx;
  const headers = authHeaders(apiKey);
  const current = isCurrentClaude(model);
  const body = { model, max_tokens: current ? limits.reasoningMaxTokens : limits.maxTokens, messages: [{ role: "user", content: user }] };
  if (system) body.system = system;
  if (current) {
    if (reasoningEffort && !caps.noReasoningEffort) body.output_config = { effort: reasoningEffort };
  } else if (/^claude-3/i.test(model) && !caps.noTemperature && Number.isFinite(temperature)) {
    body.temperature = Math.min(1, Math.max(0, temperature));
  }
  if (caps.maxTokensCap) body.max_tokens = Math.min(body.max_tokens, caps.maxTokensCap);
  if (claudeTakesFallback(model)) {
    headers["anthropic-beta"] = "server-side-fallback-2026-07-01";
    body.fallbacks = "default";
  }
  return { url: cfg.endpoint, headers, body };
}

export function parse(data) {
  if (data?.stop_reason === "refusal") {
    throw new HttpError(422, "Claude declined this request. Try rephrasing the rough prompt.");
  }
  const blocks = Array.isArray(data?.content) ? data.content : [];
  const usage = data?.usage || {};
  return {
    text: blocks.filter((b) => b?.type === "text").map((b) => b.text || "").join(""),
    truncated: data?.stop_reason === "max_tokens",
    inputTokens: (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0),
    outputTokens: usage.output_tokens || 0,
    reasoningTokens: 0,
  };
}

export function explain(err) {
  return err;
}
