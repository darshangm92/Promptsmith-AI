// The Test drive job: actually run the optimized prompt (and optionally the original) on the
// current engine, in parallel, with no system prompt. This is the only place a prompt is executed.

import { needsKey, getProvider } from "../shared/providers.js";
import { priceFor, costFor } from "../shared/pricing.js";
import { callModel } from "./llm/callModel.js";
import { HttpError } from "./llm/http.js";
import { engineFromSettings } from "./llm/options.js";
import { getSettings, getKey, redactSecrets } from "./settings.js";
import { livePricesFor } from "./models.js";

const MAX_RUN_CHARS = 40000;

export async function runTestDrive(payload, progress = () => {}) {
  const prompt = String(payload?.prompt || "").trim();
  const original = String(payload?.original || "").trim();
  const includeOriginal = payload?.includeOriginal !== false && !!original;
  if (!prompt) throw new HttpError(400, "There is no optimized prompt to test yet.");
  if (prompt.length > MAX_RUN_CHARS || original.length > MAX_RUN_CHARS) throw new HttpError(400, "That prompt is too long to test drive.");

  const settings = await getSettings();
  const engine = engineFromSettings(settings);
  const cfg = getProvider(engine.provider);
  const apiKey = await getKey(engine.provider);
  if (needsKey(engine.provider) && !apiKey) throw new HttpError(401, `Add your ${cfg.label} API key in Settings first.`);
  const price = priceFor(engine.provider, engine.model, await livePricesFor(engine.provider));

  const run = async (text) => {
    const started = Date.now();
    try {
      const r = await callModel(
        { provider: engine.provider, model: engine.model, temperature: engine.temperature, reasoningEffort: engine.reasoningEffort, system: "", user: text, json: false },
        { apiKey, limits: settings.advanced, timeoutMs: settings.advanced.timeoutMs },
      );
      return {
        ok: true, text: r.text, truncated: r.truncated, inputTokens: r.inputTokens, outputTokens: r.outputTokens,
        cost: costFor(price, r.inputTokens, r.outputTokens), durationMs: Date.now() - started,
      };
    } catch (err) {
      return { ok: false, status: err.status || 0, error: await redactSecrets(err.message || "The run failed.") };
    }
  };

  progress("calling");
  const [optimized, originalRun] = await Promise.all([run(prompt), includeOriginal ? run(original) : Promise.resolve(null)]);
  if (!optimized.ok && (!originalRun || !originalRun.ok)) throw new HttpError(optimized.status || 0, optimized.error);
  return { optimized, original: originalRun, provider: engine.provider, model: engine.model };
}
