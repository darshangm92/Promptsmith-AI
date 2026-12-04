// Price table (USD per 1M tokens, standard tier) and cost helpers.
// Unknown models return null and show "price n/a": we never invent prices.

export const PRICES = Object.freeze({
  "openai/gpt-oss-120b": { input: 0.15, output: 0.6 },
  "openai/gpt-oss-20b": { input: 0.075, output: 0.3 },
  "qwen/qwen3.8-27b": { input: 0.8, output: 4 },
  "gpt-6.1-sol": { input: 2, output: 10 },
  "gpt-6-luna": { input: 0.1, output: 0.5 },
  "gpt-6-astra": { input: 10, output: 50 },
  "gpt-5.6-sol": { input: 4, output: 20 },
  "gpt-5.6-terra": { input: 2, output: 12 },
  "gpt-5.6-luna": { input: 0.2, output: 1.2 },
  "gpt-5.5": { input: 5, output: 30 },
  "gpt-5.4-mini": { input: 0.75, output: 4.5 },
  "gpt-5.4-nano": { input: 0.2, output: 1.25 },
  "claude-fable-5-2": { input: 8, output: 40 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, tiers: [{ above: 100000, input: 0.5, output: 2.5 }] },
  "gemini-4-argon": { input: 2, output: 10, changes: [{ from: "2026-12-01", input: 4, output: 20 }] },
  "mercury-2": { input: 0.25, output: 0.75, unverified: true },
});

function applyChanges(entry, now) {
  const today = (now instanceof Date ? now : new Date(now || Date.now())).toISOString().slice(0, 10);
  let price = { input: entry.input, output: entry.output };
  for (const change of entry.changes || []) {
    if (today >= change.from) price = { input: change.input, output: change.output };
  }
  const out = { ...price };
  if (entry.tiers) out.tiers = entry.tiers;
  if (entry.unverified) out.unverified = true;
  return out;
}

/**
 * Price for a provider and model, or null when unknown.
 * Order: Ollama is free, then live prices (OpenRouter), then an exact match,
 * then the longest known id the model starts with (dated snapshots).
 */
export function priceFor(provider, model, livePrices, now) {
  if (provider === "ollama") return { input: 0, output: 0, local: true };
  if (!model) return null;
  const live = livePrices && livePrices[model];
  if (live && Number.isFinite(live.input) && Number.isFinite(live.output)) {
    return { input: live.input, output: live.output, live: true };
  }
  if (PRICES[model]) return applyChanges(PRICES[model], now);
  let bestKey = "";
  for (const key of Object.keys(PRICES)) {
    if (model.startsWith(key) && key.length > bestKey.length) bestKey = key;
  }
  return bestKey ? applyChanges(PRICES[bestKey], now) : null;
}

/** Cost in USD for a call, or null when the price is unknown. */
export function costFor(price, inputTokens, outputTokens) {
  if (!price) return null;
  const inTok = Number(inputTokens) || 0;
  const outTok = Number(outputTokens) || 0;
  let { input, output } = price;
  for (const tier of price.tiers || []) {
    if (inTok > tier.above) ({ input, output } = tier);
  }
  return (inTok * input + outTok * output) / 1e6;
}

export function formatCost(usd) {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return "n/a";
  if (usd === 0) return "$0";
  if (usd < 0.0001) return "< $0.0001";
  if (usd < 0.01) return "$" + usd.toFixed(4);
  return "$" + usd.toFixed(3);
}

function perMillion(n) {
  return "$" + String(Number(n.toFixed(3)));
}

/** One-line price summary for the Engine card. */
export function priceLabel(price) {
  if (!price) return "price n/a";
  if (price.local) return "free (runs locally)";
  let text = `${perMillion(price.input)} in / ${perMillion(price.output)} out per 1M tokens`;
  if (price.unverified) text += " (check pricing)";
  return text;
}
