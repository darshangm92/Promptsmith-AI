// OpenAI Chat Completions adapter. Reasoning models (gpt-5*, gpt-6*, o<digit>*) get no temperature,
// a developer-role system message, reasoning_effort and the reasoning token budget.

import { isOpenAIReasoning } from "../../../shared/providers.js";
import { HttpError } from "../http.js";

export function authHeaders(apiKey) {
  return { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };
}

export function buildRequest(opts, ctx) {
  const { model, temperature, reasoningEffort, system, user, json } = opts;
  const { cfg, apiKey, limits, caps = {} } = ctx;
  const reasoning = isOpenAIReasoning(model);
  const messages = [];
  if (system) messages.push({ role: reasoning ? "developer" : "system", content: system });
  messages.push({ role: "user", content: user });
  const body = { model, messages };
  let maxTokens;
  if (reasoning) {
    if (reasoningEffort && !caps.noReasoningEffort) body.reasoning_effort = reasoningEffort;
    maxTokens = limits.reasoningMaxTokens;
  } else {
    if (!caps.noTemperature && Number.isFinite(temperature)) body.temperature = Math.min(2, Math.max(0, temperature));
    maxTokens = limits.maxTokens;
  }
  if (caps.maxTokensCap) maxTokens = Math.min(maxTokens, caps.maxTokensCap);
  body.max_completion_tokens = maxTokens;
  if (json && !caps.noJson) body.response_format = { type: "json_object" };
  return { url: cfg.endpoint, headers: authHeaders(apiKey), body };
}

function contentText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === "string" ? p : p?.text || "")).join("");
  return "";
}

export function parse(data) {
  const choice = data?.choices?.[0] || {};
  const usage = data?.usage || {};
  return {
    text: contentText(choice.message?.content),
    truncated: choice.finish_reason === "length",
    inputTokens: usage.prompt_tokens || 0,
    outputTokens: usage.completion_tokens || 0,
    reasoningTokens: usage.completion_tokens_details?.reasoning_tokens || 0,
  };
}

export function explain(err, { model } = {}) {
  const text = `${err?.message || ""} ${err?.upstream?.message || ""}`;
  if (/responses api|v1\/responses|only supported in v1\/responses/i.test(text)) {
    return new HttpError(err.status || 400, `${model} only works on OpenAI's Responses API. PromptSmith uses Chat Completions, so pick another model.`, err.upstream);
  }
  return err;
}
