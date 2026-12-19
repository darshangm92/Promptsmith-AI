// The Forge job: validate input, call the current engine with the Lyra system prompt,
// parse and normalize the JSON reply, and wrap it as a history entry.

import { STORE, MAX_PROMPT_CHARS, MAX_EXTRA_CHARS, MAX_REFINEMENT_CHARS, MAX_ANSWERS, TARGETS, MODES, REQUEST_TYPES } from "../shared/constants.js";
import { needsKey, getProvider } from "../shared/providers.js";
import { refinementContext } from "../shared/checks.js";
import { parseModelJson, normalizeResult, filledPrompt } from "../shared/result.js";
import { clipRaw } from "../shared/debug.js";
import { priceFor, costFor } from "../shared/pricing.js";
import { SYSTEM_PROMPT, buildUserMessage } from "./prompts/lyra.js";
import { callModel } from "./llm/callModel.js";
import { HttpError } from "./llm/http.js";
import { engineFromSettings } from "./llm/options.js";
import { getSettings, getKey } from "./settings.js";
import { livePricesFor } from "./models.js";

function newId() {
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

// CHK-01: use the same storage snapshot for the parent and any 1.x ancestors.
async function findEntry(id) {
  if (!id) return {};
  const data = await chrome.storage.local.get([STORE.HISTORY, STORE.CURRENT]);
  const current = data[STORE.CURRENT];
  const history = data[STORE.HISTORY] || [];
  return { parent: current?.id === id ? current : history.find((e) => e.id === id), history };
}

function cleanInput(payload) {
  const pass = ["optimize", "answers", "refine"].includes(payload.pass) ? payload.pass : "optimize";
  const roughPrompt = String(payload.roughPrompt || "").trim();
  if (!roughPrompt) throw new HttpError(400, "Type a rough prompt first.");
  if (roughPrompt.length > MAX_PROMPT_CHARS) {
    throw new HttpError(400, `Your prompt is ${roughPrompt.length.toLocaleString()} characters. Keep it under ${MAX_PROMPT_CHARS.toLocaleString()}.`);
  }
  const extra = String(payload.extra || "").trim();
  if (extra.length > MAX_EXTRA_CHARS) throw new HttpError(400, `Extra notes are limited to ${MAX_EXTRA_CHARS} characters.`);
  const refinement = String(payload.refinement || "").trim();
  if (refinement.length > MAX_REFINEMENT_CHARS) throw new HttpError(400, `Refinements are limited to ${MAX_REFINEMENT_CHARS} characters.`);
  if (pass === "refine" && !refinement) throw new HttpError(400, "Say how you want the prompt refined.");
  const answers = Array.isArray(payload.answers) ? payload.answers : [];
  if (answers.length > MAX_ANSWERS) throw new HttpError(400, "Lyra asks at most 3 questions.");
  return {
    pass,
    roughPrompt,
    targetAI: TARGETS.some((t) => t.id === payload.targetAI) ? payload.targetAI : "ChatGPT",
    mode: MODES.some((m) => m.id === payload.mode) ? payload.mode : "AUTO",
    requestType: REQUEST_TYPES.includes(payload.requestType) ? payload.requestType : "Auto-detect",
    extra,
    refinement,
    answers: answers.map((a) => ({ question: String(a.question || "").slice(0, 600), answer: String(a.answer || "").trim().slice(0, 1000) })),
  };
}

// HLT-05: store the result without grading either prompt.
export async function runOptimize(payload, progress = () => {}) {
  const started = Date.now();
  const input = cleanInput(payload || {});
  const settings = await getSettings();
  const engine = engineFromSettings(settings);
  const cfg = getProvider(engine.provider);
  const apiKey = await getKey(engine.provider);
  if (needsKey(engine.provider) && !apiKey) throw new HttpError(401, `Add your ${cfg.label} API key in Settings first.`);

  let parent = null;
  let previous = null;
  let checkContext;
  if (input.pass === "refine" || input.pass === "answers") {
    const saved = await findEntry(payload.parentId);
    parent = saved.parent;
    if (input.pass === "refine") {
      if (!parent || parent.result?.status !== "optimized") throw new HttpError(400, "Couldn't find the prompt to refine. Open it from the Library and try again.");
      // CHK-01: keep provenance local, outside the message sent to Lyra.
      checkContext = refinementContext(parent, saved.history);
      previous = {
        targetAI: parent.input.targetAI,
        mode: parent.result.mode,
        requestType: parent.result.requestType || parent.input.requestType,
        slots: parent.result.slots,
        scorecard: parent.result.scorecard,
        prompt: filledPrompt(parent),
      };
      input.targetAI = parent.input.targetAI;
      input.mode = parent.result.mode;
      input.requestType = parent.result.requestType || parent.input.requestType;
    }
  }

  progress("calling");
  const user = buildUserMessage({ ...input, previous });
  const reply = await callModel(
    { provider: engine.provider, model: engine.model, temperature: engine.temperature, reasoningEffort: engine.reasoningEffort, system: SYSTEM_PROMPT, user, json: true },
    { apiKey, limits: settings.advanced, timeoutMs: settings.advanced.timeoutMs },
  );

  progress("parsing");
  let result;
  try {
    result = normalizeResult(parseModelJson(reply.text));
  } catch (err) {
    // A reply cut off at max tokens is the usual cause of broken JSON, so say that first.
    const message = reply.truncated
      ? `The reply was cut off at the max output tokens (${reply.outputTokens ?? "?"} used), so its JSON is incomplete. Raise Max tokens in Settings > Advanced, lower the reasoning effort, or switch Mode to Basic.`
      : err.message;
    throw Object.assign(new HttpError(422, message), {
      details: {
        pass: input.pass,
        provider: engine.provider,
        model: engine.model,
        truncated: Boolean(reply.truncated),
        maxTokens: `${settings.advanced.maxTokens} (reasoning models: ${settings.advanced.reasoningMaxTokens})`,
        inputTokens: reply.inputTokens,
        outputTokens: reply.outputTokens,
        reasoningTokens: reply.reasoningTokens,
        replyChars: String(reply.text || "").length,
        cause: message === err.message ? undefined : err.message,
        rawReply: clipRaw(reply.text),
      },
    });
  }
  if (input.pass === "answers" && result.status === "needs_input") {
    throw new HttpError(422, "The model asked more questions after getting answers. Try again, or switch Mode to Basic.");
  }

  const warnings = [];
  if (reply.truncated) warnings.push("The reply hit the max output tokens, so it may be incomplete. Raise the limit in Settings > Advanced.");
  const price = priceFor(engine.provider, engine.model, await livePricesFor(engine.provider));

  return {
    id: newId(),
    parentId: parent ? parent.id : null,
    createdAt: Date.now(),
    pass: input.pass,
    starred: false,
    input: {
      roughPrompt: input.roughPrompt,
      targetAI: input.targetAI,
      mode: input.mode,
      requestType: input.requestType,
      extra: input.extra,
      refinement: input.refinement,
      answers: input.answers,
    },
    result,
    filled: {},
    ...(checkContext ? { checkContext } : {}),
    meta: {
      provider: engine.provider,
      model: engine.model,
      inputTokens: reply.inputTokens,
      outputTokens: reply.outputTokens,
      reasoningTokens: reply.reasoningTokens,
      cost: costFor(price, reply.inputTokens, reply.outputTokens),
      warnings,
      durationMs: Date.now() - started,
    },
  };
}
