// Forge tab: rough prompt box, live Prompt Health, quick-start templates, forge settings,
// the Forge button and its DIAGNOSE / SLOT / BUILD / VERIFY stepper. Also runs optimize jobs
// for the Result tab (answers, use defaults, refine) through runForge().

import { STORE, TARGETS, MODES, REQUEST_TYPES, JOB_KIND, MAX_PROMPT_CHARS } from "../shared/constants.js";
import { analyzePrompt, scoreTone } from "../shared/analyzer.js";
import { TEMPLATE_ROLES, templatesFor, firstBracket } from "../shared/templates.js";
import { getProvider } from "../shared/providers.js";
import { el, $, $$, clear, icon, toast, toastError, busy, banner, errorBanner, segmented, setSegmented, getSettings, saveSettings, switchTab, wordsAndTokens, emit, on, setIcon } from "./ui.js";
import { runJob } from "./job.js";
import { providerReady } from "./engine.js";
import { grabFromActiveTab } from "./page.js";

const RING = 314.16;
let draftTimer = null;
let forging = false;

const rough = () => $("#rough");

// ---------- draft ----------
function saveDraftSoon() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    chrome.storage.local.set({ [STORE.DRAFT]: { rough: rough().value, extra: $("#extra").value } });
  }, 300);
}

async function loadDraft() {
  const data = await chrome.storage.local.get(STORE.DRAFT);
  const draft = data[STORE.DRAFT];
  if (draft && typeof draft === "object") {
    rough().value = String(draft.rough || "").slice(0, MAX_PROMPT_CHARS);
    $("#extra").value = String(draft.extra || "").slice(0, 1500);
    if ($("#extra").value) $("#extraDetails").open = true;
  }
}

/** Replace the box text, optionally selecting a range, and refresh health. */
export function setRough(text, { select = null, focus = true } = {}) {
  const box = rough();
  box.value = String(text || "").slice(0, MAX_PROMPT_CHARS);
  updateHealth();
  saveDraftSoon();
  if (focus) {
    box.focus();
    if (select) box.setSelectionRange(select.start, select.end);
  }
}

// ---------- health ----------
function updateHealth() {
  const text = rough().value;
  const r = analyzePrompt(text);
  $("#roughStats").textContent = wordsAndTokens(text);
  const tone = scoreTone(r.score);
  const arc = $("#gaugeArc");
  arc.setAttribute("stroke-dashoffset", String(RING * (1 - r.score / 100)));
  arc.setAttribute("class", `gauge-arc tone-${tone}`);
  $("#healthScore").textContent = String(r.score);
  const label = $("#healthLabel");
  label.textContent = r.label;
  label.className = `badge ${r.words ? "tone-" + tone : ""}`;

  const chips = clear($("#healthChips"));
  for (const s of r.signals) {
    const state = s.on ? "on" : s.value > 0 ? "part" : "off";
    const word = s.on ? "found" : s.value > 0 ? "partly there" : "missing";
    chips.append(el("span", { class: `sig ${state}`, title: `${s.name}: ${word}`, text: s.chip }));
  }
  const tips = clear($("#healthTips"));
  const list = r.words ? r.tips : ["Start typing. Lyra fills whatever you leave out."];
  for (const tip of list) tips.append(el("li", {}, [icon("bulb"), el("span", { text: tip })]));
}

// ---------- templates ----------
function initTemplates() {
  const role = getSettings().templateRole;
  segmented($("#roleSeg"), TEMPLATE_ROLES.map((r) => ({ id: r.id, label: r.label, title: r.title })), role, (v) => {
    saveSettings({ templateRole: v });
    renderTemplates(v);
  });
  renderTemplates(role);
}

function renderTemplates(role) {
  const grid = clear($("#templateGrid"));
  for (const t of templatesFor(role)) {
    grid.append(el("button", { class: "template-btn", type: "button", title: t.text, onclick: () => useTemplate(t) }, [
      el("span", { class: "template-emoji", "aria-hidden": "true", text: t.emoji }),
      el("span", { text: t.title }),
    ]));
  }
}

async function useTemplate(t) {
  const previous = rough().value;
  const prevSettings = { requestType: getSettings().requestType, targetAI: getSettings().targetAI };
  const patch = { requestType: t.type };
  if (t.target) patch.targetAI = t.target;
  await saveSettings(patch);
  renderForgeSettings();
  setRough(t.text, { select: firstBracket(t.text) });
  if (previous.trim() && previous !== t.text) {
    toast(`Loaded "${t.title}".`, {
      action: "Undo",
      onAction: async () => {
        await saveSettings(prevSettings);
        renderForgeSettings();
        setRough(previous);
      },
    });
  }
}

// ---------- forge settings ----------
function renderForgeSettings() {
  const s = getSettings();
  setSegmented($("#targetSeg"), s.targetAI);
  setSegmented($("#modeSeg"), s.mode);
  $("#modeHint").textContent = MODES.find((m) => m.id === s.mode)?.hint || "";
  $("#requestType").value = s.requestType;
}

function initForgeSettings() {
  const s = getSettings();
  segmented($("#targetSeg"), TARGETS.map((t) => ({ id: t.id, label: t.label, title: t.id })), s.targetAI, (v) => saveSettings({ targetAI: v }));
  segmented($("#modeSeg"), MODES.map((m) => ({ id: m.id, label: m.label, title: m.hint })), s.mode, (v) => {
    saveSettings({ mode: v });
    $("#modeHint").textContent = MODES.find((m) => m.id === v)?.hint || "";
  });
  const select = $("#requestType");
  for (const t of REQUEST_TYPES) select.append(el("option", { value: t, text: t }));
  select.addEventListener("change", () => saveSettings({ requestType: select.value }));
  renderForgeSettings();
}

// ---------- stepper ----------
function startStepper() {
  const stepper = $("#stepper");
  stepper.hidden = false;
  let step = 0;
  const paint = () => {
    for (const li of $$("li", stepper)) {
      const i = Number(li.dataset.step);
      li.classList.toggle("done", i < step);
      li.classList.toggle("active", i === step);
    }
  };
  paint();
  const timer = setInterval(() => {
    if (step < 2) {
      step++;
      paint();
    }
  }, 2200);
  return {
    verify() {
      step = 3;
      paint();
    },
    stop() {
      clearInterval(timer);
      stepper.hidden = true;
    },
  };
}

// ---------- running jobs ----------
/**
 * Run an optimize job. Used by the Forge button and by the Result tab.
 * opts.button gets a busy state; opts.stepper shows the 4-step stepper; opts.onError shows errors.
 */
export async function runForge(payload, { button, busyLabel = "Lyra is forging…", stepper = false, onError } = {}) {
  if (forging) {
    toast("Lyra is already forging. Give it a moment.");
    return null;
  }
  const cfg = getProvider(getSettings().provider);
  if (!providerReady()) {
    const err = new Error(`Add your ${cfg.label} API key in Settings first.`);
    if (onError) onError(err, true);
    else toastError(err);
    return null;
  }
  forging = true;
  emit("forging", true);
  const restore = busy(button, busyLabel);
  const steps = stepper ? startStepper() : null;
  try {
    const entry = await runJob(JOB_KIND.OPTIMIZE, payload, {
      onProgress: (stage) => {
        if (stage === "parsing") steps?.verify();
      },
    });
    emit("entry", entry);
    switchTab("result");
    if (entry.result.status === "optimized") {
      toast(`Forged! Health ${entry.scores.before.score} → ${entry.scores.after.score}`);
    } else {
      toast("Lyra needs a few details first.");
    }
    return entry;
  } catch (err) {
    if (onError) onError(err, false);
    else toastError(err);
    return null;
  } finally {
    steps?.stop();
    restore();
    forging = false;
    emit("forging", false);
  }
}

function showForgeError(err, needsKey) {
  const area = clear($("#forgeBanner"));
  const extra = needsKey
    ? el("button", { class: "btn small", type: "button", onclick: () => { switchTab("settings"); emit("focus-key", getSettings().provider); } }, [icon("key"), el("span", { text: "Open Settings" })])
    : null;
  area.append(needsKey ? banner(err.message, "warn", extra) : errorBanner(err));
}

async function forgeFromBox() {
  clear($("#forgeBanner"));
  const text = rough().value.trim();
  if (!text) {
    showForgeError(new Error("Type a rough prompt first. Even one line is enough."), false);
    rough().focus();
    return;
  }
  const s = getSettings();
  await runForge(
    { pass: "optimize", roughPrompt: text, targetAI: s.targetAI, mode: s.mode, requestType: s.requestType, extra: $("#extra").value.trim() },
    { button: $("#forgeBtn"), stepper: true, onError: showForgeError },
  );
}

// ---------- toolbar ----------
async function pasteFromClipboard() {
  try {
    const text = await navigator.clipboard.readText();
    if (!text) throw new Error("empty");
    setRough(text);
  } catch {
    rough().focus();
    toast("Press Ctrl+V to paste into the box.");
  }
}

function clearBox() {
  const previous = rough().value;
  if (!previous) return;
  setRough("");
  toast("Cleared the box.", { action: "Undo", onAction: () => setRough(previous) });
}

async function fromPage(e) {
  const restore = busy(e.currentTarget, "Grabbing…");
  try {
    const got = await grabFromActiveTab();
    if (got) {
      setRough(got.text);
      toast(`Grabbed from the page's ${got.source}`);
    }
  } catch (err) {
    toastError(err);
  } finally {
    restore();
  }
}

export async function initForge() {
  await loadDraft();
  initTemplates();
  initForgeSettings();
  updateHealth();

  rough().addEventListener("input", () => {
    updateHealth();
    saveDraftSoon();
  });
  $("#extra").addEventListener("input", saveDraftSoon);
  $("#panel-forge").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      forgeFromBox();
    }
  });
  $("#forgeBtn").addEventListener("click", forgeFromBox);
  $("#pasteBtn").addEventListener("click", pasteFromClipboard);
  $("#clearBtn").addEventListener("click", clearBox);
  $("#fromPage").addEventListener("click", fromPage);
  on("settings", renderForgeSettings);
  on("forging", (active) => {
    if (!active) setIcon($("#forgeBtn svg"), "hammer");
  });
}
