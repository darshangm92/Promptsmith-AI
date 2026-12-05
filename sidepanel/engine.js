// Engine card (provider, model, custom id, temperature, effort) and the header engine pill.
// Shows or hides temperature and effort per model, lists starter plus live models, and warns when the
// selected model is missing from the live list (FRG-03). It never switches the model by itself.

import { MSG, CUSTOM_MODEL_RE } from "../shared/constants.js";
import { PROVIDERS, PROVIDER_IDS, getProvider, samplingFor, shortLabel, middleTruncate, staleModel, recommendedModel } from "../shared/providers.js";
import { priceFor, priceLabel } from "../shared/pricing.js";
import { el, $, clear, on, emit, send, busy, toastError, toast, getSettings, saveSettings, switchTab, banner, icon } from "./ui.js";

let status = {};
let catalog = { seed: [], ids: [], pricing: {}, live: false };
let catalogFor = "";

export function providerReady(id = getSettings().provider) {
  return !!status[id];
}

export function currentModel(s = getSettings()) {
  const custom = String(s.customModel?.[s.provider] || "").trim();
  if (custom) return custom;
  if (s.model) return s.model;
  return getProvider(s.provider)?.seed[0] || "";
}

export function engineLabel() {
  const s = getSettings();
  return `${getProvider(s.provider)?.label || s.provider} · ${currentModel(s)}`;
}

export async function refreshStatus() {
  try {
    const reply = await send(MSG.STATUS);
    status = reply.providers || {};
  } catch (err) {
    console.warn("PromptSmith: status check failed", err);
  }
  renderProviders();
  renderPill();
  renderStale();
  emit("status", status);
  return status;
}

export function getStatus() {
  return status;
}

/** FRG-03: the model check result for the current provider and model, or null. */
function currentStale() {
  const s = getSettings();
  if (catalogFor !== s.provider) return null;
  const custom = !!String(s.customModel?.[s.provider] || "").trim();
  return staleModel({ provider: s.provider, model: currentModel(s), custom, live: catalog.live, liveIds: catalog.ids });
}

/** FRG-03: short provider name and a middle-truncated model id; the full text is in the tooltip and name. */
function renderPill() {
  const s = getSettings();
  const cfg = getProvider(s.provider);
  const ready = providerReady();
  const pill = $("#enginePill");
  const stale = ready ? currentStale() : null;
  const warn = stale && stale.kind !== "custom";
  pill.classList.toggle("ready", ready);
  pill.classList.toggle("stale", !!warn);
  const text = clear($("#enginePillText"));
  if (!$(".pill-warn", pill)) pill.insertBefore(icon("alert", "pill-warn"), text); // before measuring
  if (ready) {
    const id = currentModel(s);
    const providerSpan = el("span", { class: "pill-provider", text: `${shortLabel(s.provider)} · ` });
    const modelSpan = el("span", { text: id });
    text.append(providerSpan, modelSpan);
    // Shorten from the middle only as far as the pill's width needs. If the model id would drop under
    // 12 characters, give it the provider's room instead (the provider stays in the tooltip and name).
    const fit = (min) => {
      let max = id.length;
      while (text.scrollWidth > text.clientWidth && max > min) modelSpan.textContent = middleTruncate(id, --max);
      return max;
    };
    if (fit(12) <= 12 && text.scrollWidth > text.clientWidth) {
      providerSpan.remove();
      modelSpan.textContent = id;
      fit(8);
    }
  } else {
    text.textContent = `Add ${cfg.label} key`;
  }
  const full = ready
    ? `Engine: ${engineLabel()}.${warn ? ` ${stale.message}` : ""} Click to change.`
    : `Add your ${cfg.label} API key in Settings`;
  pill.title = full;
  pill.setAttribute("aria-label", full);
  $("#engineSummary").textContent = engineLabel();
}

/** FRG-03: the notice in the Engine card, with a one-click "Use <model>" for a recommended model. */
function renderStale() {
  const area = clear($("#staleNote"));
  const stale = providerReady() ? currentStale() : null;
  if (!stale) return;
  const s = getSettings();
  const rec = stale.kind === "custom" ? null : recommendedModel(catalog.seed.length ? catalog.seed : getProvider(s.provider).seed, catalog.ids);
  const use = rec
    ? el("button", { class: "btn small", type: "button", onclick: () => adoptModel(rec) }, [el("span", { text: `Use ${rec}` })])
    : null;
  const note = banner(stale.message, stale.kind === "custom" ? "info" : "warn", use);
  note.classList.add("stack");
  area.append(note);
}

/** Switch to the recommended model only when the user clicks "Use <model>". */
async function adoptModel(model) {
  const s = getSettings();
  const customModel = { ...(s.customModel || {}) };
  delete customModel[s.provider];
  await saveSettings({ model, customModel });
  toast(`Now using ${model}.`);
}

function renderProviders() {
  const select = $("#provider");
  const value = getSettings().provider;
  clear(select);
  for (const id of PROVIDER_IDS) {
    const cfg = PROVIDERS[id];
    const suffix = cfg.needsKey === false ? "" : status[id] ? "" : " (no key yet)";
    select.append(el("option", { value: id, text: cfg.label + suffix, selected: id === value }));
  }
  select.value = value;
}

function renderModels() {
  const s = getSettings();
  const cfg = getProvider(s.provider);
  const select = $("#model");
  clear(select);
  const seed = catalog.seed.length ? catalog.seed : cfg.seed;
  const picked = s.model || seed[0];
  const recommended = el("optgroup", { label: "Recommended" });
  const seen = new Set();
  for (const id of seed) {
    recommended.append(el("option", { value: id, text: id }));
    seen.add(id);
  }
  if (picked && !seen.has(picked) && !catalog.ids.includes(picked)) {
    recommended.append(el("option", { value: picked, text: picked }));
    seen.add(picked);
  }
  select.append(recommended);
  if (catalog.ids.length) {
    const where = s.provider === "ollama" ? "on your machine" : "on your key";
    const all = el("optgroup", { label: `All models ${where} (${catalog.ids.length})` });
    for (const id of catalog.ids) all.append(el("option", { value: id, text: id }));
    select.append(all);
  }
  select.value = picked;
  const hasCustom = !!String(s.customModel?.[s.provider] || "").trim();
  select.disabled = hasCustom;
  select.title = hasCustom ? "A custom model id is set for this provider, so it overrides this list." : "";
  renderInfo();
}

function renderInfo() {
  const s = getSettings();
  const model = currentModel(s);
  const price = priceFor(s.provider, model, catalog.pricing);
  const source = catalog.live ? "live list" : "starter list";
  $("#modelInfo").textContent = `${priceLabel(price)} · ${source}`;
}

function renderSampling() {
  const s = getSettings();
  const sampling = samplingFor(s.provider, currentModel(s));
  $("#tempRow").hidden = !sampling.temperature;
  $("#effortRow").hidden = !sampling.effort;
  $("#effortNote").textContent = sampling.note;
  const max = 1.5;
  $("#temperature").value = String(Math.min(max, s.temperature));
  $("#tempValue").textContent = Number(Math.min(max, s.temperature)).toFixed(1);
  $("#effort").value = s.reasoningEffort;
}

function renderCustom() {
  const s = getSettings();
  const input = $("#customModel");
  if (document.activeElement !== input) input.value = s.customModel?.[s.provider] || "";
  input.classList.remove("invalid");
  $("#customModelHint").classList.remove("error");
  $("#customModelHint").textContent = input.value ? "Using this id instead of the list above." : "";
}

function renderAll() {
  renderProviders();
  renderModels();
  renderCustom();
  renderSampling();
  renderPill();
  renderStale();
}

/** Load the model list for the current provider (cached unless refresh). */
export async function loadModels(refresh = false) {
  const provider = getSettings().provider;
  try {
    const reply = await send(MSG.MODELS, { provider, refresh });
    if (getSettings().provider !== provider) return;
    catalog = { seed: reply.seed, ids: reply.ids, pricing: reply.pricing || {}, live: !!reply.live };
    catalogFor = provider;
  } catch (err) {
    if (refresh) throw err;
    catalog = { seed: getProvider(provider).seed, ids: [], pricing: {}, live: false };
    catalogFor = provider;
  }
  renderModels();
  renderSampling();
  renderPill();
  renderStale();
}

function saveCustom() {
  const s = getSettings();
  const input = $("#customModel");
  const value = input.value.trim();
  const hint = $("#customModelHint");
  if (value && !CUSTOM_MODEL_RE.test(value)) {
    input.classList.add("invalid");
    hint.classList.add("error");
    hint.textContent = "Use letters, numbers and . _ : - / @ only (up to 120 characters).";
    return;
  }
  const customModel = { ...(s.customModel || {}) };
  if (value) customModel[s.provider] = value;
  else delete customModel[s.provider];
  saveSettings({ customModel });
}

export async function initEngine() {
  renderAll();
  new ResizeObserver(() => renderPill()).observe($(".app-header"));
  await refreshStatus();
  if (!providerReady()) $("#engineCard").open = true;
  loadModels(false);

  $("#provider").addEventListener("change", async (e) => {
    await saveSettings({ provider: e.target.value, model: "" });
    catalog = { seed: getProvider(e.target.value).seed, ids: [], pricing: {}, live: false };
    renderAll();
    loadModels(false);
  });

  $("#model").addEventListener("change", (e) => saveSettings({ model: e.target.value }));

  $("#refreshModels").addEventListener("click", async (e) => {
    const restore = busy(e.currentTarget);
    try {
      await loadModels(true);
      toast(`Loaded ${catalog.ids.length} models from ${getProvider(getSettings().provider).label}.`);
    } catch (err) {
      toastError(err);
    } finally {
      restore();
    }
  });

  const custom = $("#customModel");
  custom.addEventListener("change", saveCustom);
  custom.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      saveCustom();
    }
  });

  $("#temperature").addEventListener("input", (e) => {
    $("#tempValue").textContent = Number(e.target.value).toFixed(1);
  });
  $("#temperature").addEventListener("change", (e) => saveSettings({ temperature: Number(e.target.value) }));
  $("#effort").addEventListener("change", (e) => saveSettings({ reasoningEffort: e.target.value }));

  $("#enginePill").addEventListener("click", () => {
    if (!providerReady()) {
      switchTab("settings");
      emit("focus-key", getSettings().provider);
      return;
    }
    switchTab("forge");
    const card = $("#engineCard");
    card.open = true;
    card.scrollIntoView({ behavior: "smooth", block: "start" });
    $("#provider").focus({ preventScroll: true });
  });

  on("settings", () => {
    if (catalogFor !== getSettings().provider) {
      catalog = { seed: getProvider(getSettings().provider).seed, ids: [], pricing: {}, live: false };
      loadModels(false);
    }
    renderAll();
  });
  on("models-updated", (provider) => {
    if (provider === getSettings().provider) loadModels(false);
  });
}
