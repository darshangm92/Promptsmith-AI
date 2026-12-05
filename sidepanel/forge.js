// Forge tab: rough prompt box (with [placeholder] highlights and Tab-to-next-placeholder), live Prompt
// Health with actionable chips and tips, quick-start templates, forge settings and their summary, the
// Forge button and its DIAGNOSE / SLOT / BUILD / VERIFY stepper. Also runs optimize jobs for the Result
// tab (answers, use defaults, refine) through runForge(). Placeholder parsing lives in shared/placeholders.js.

import { STORE, TARGETS, MODES, REQUEST_TYPES, JOB_KIND, MAX_PROMPT_CHARS, forgeSummary, quickStartCollapsed } from "../shared/constants.js";
import { analyzePrompt, SIGNALS } from "../shared/analyzer.js";
import { TEMPLATE_ROLES, templatesFor, firstBracket } from "../shared/templates.js";
import { findBrackets, nextBracket, applyScaffold, SCAFFOLDS } from "../shared/placeholders.js";
import { getProvider } from "../shared/providers.js";
import { el, $, $$, clear, icon, toast, toastError, busy, banner, errorBanner, segmented, setSegmented, getSettings, saveSettings, switchTab, wordsAndTokens, emit, on, setIcon } from "./ui.js";
import { runJob } from "./job.js";
import { providerReady } from "./engine.js";
import { grabFromActiveTab } from "./page.js";

const RING = 314.16;
let draftTimer = null;
let forging = false;
let chipFocus = 0; // HLT-03: roving tabindex position among the signal chips
let noteShownFor = null; // HLT-04: the text the unfilled-placeholder note was shown for

const rough = () => $("#rough");
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const signalName = (key) => SIGNALS.find((s) => s.key === key)?.name || key;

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
  onBoxChanged();
  saveDraftSoon();
  if (focus) {
    box.focus();
    if (select) box.setSelectionRange(select.start, select.end);
  }
}

function onBoxChanged() {
  hidePlaceholderNote();
  updateHealth();
  renderMirror();
}

// ---------- HLT-04 placeholder highlights ----------
/** Mirror the textarea text behind it, wrapping each [placeholder] in a <mark>. Text nodes only. */
function renderMirror() {
  const text = rough().value;
  const mirror = clear($("#roughMirror"));
  let at = 0;
  for (const b of findBrackets(text)) {
    mirror.append(document.createTextNode(text.slice(at, b.start)), el("mark", { text: b.text }));
    at = b.end;
  }
  // A trailing newline keeps the last (possibly empty) line the same height as in the textarea.
  mirror.append(document.createTextNode(`${text.slice(at)}\n`));
  syncMirror();
}

/** Keep the mirror's width (the textarea may show a scrollbar) and scroll position in step. */
function syncMirror() {
  const box = rough();
  const mirror = $("#roughMirror");
  mirror.style.width = `${box.clientWidth + 2}px`; // + the 1 px border on each side
  mirror.style.height = `${box.offsetHeight}px`;
  mirror.scrollTop = box.scrollTop;
}

/** HLT-04: Tab jumps to the next placeholder after the caret; with none left, Tab moves focus as usual. */
function onRoughKeydown(e) {
  if (e.key !== "Tab" || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
  const box = rough();
  const next = nextBracket(box.value, box.selectionEnd);
  if (!next) return;
  e.preventDefault();
  box.setSelectionRange(next.start, next.end);
}

function selectFirstPlaceholder() {
  const first = findBrackets(rough().value)[0];
  rough().focus();
  if (first) rough().setSelectionRange(first.start, first.end);
}

// ---------- HLT-04 unfilled placeholder note ----------
function showPlaceholderNote(count) {
  const many = count !== 1;
  $("#phNoteText").textContent = `${count} placeholder${many ? "s are" : " is"} still in your prompt. Lyra will keep ${many ? "them as placeholders" : "it as a placeholder"}.`;
  $("#phNote").hidden = false;
}

function hidePlaceholderNote() {
  noteShownFor = null;
  $("#phNote").hidden = true;
}

// ---------- health ----------
function updateHealth() {
  const text = rough().value;
  const r = analyzePrompt(text);
  $("#roughStats").textContent = wordsAndTokens(text);
  const arc = $("#gaugeArc");
  arc.setAttribute("stroke-dashoffset", String(RING * (1 - r.score / 100)));
  arc.setAttribute("class", `gauge-arc tone-${r.tone || "bad"}`);
  $("#healthScore").textContent = String(r.score);
  const label = $("#healthLabel");
  label.textContent = r.label;
  label.className = `badge ${r.tone ? "tone-" + r.tone : ""}`;

  // HLT-01: "N to fill" badge
  const n = r.placeholders.length;
  const fill = $("#fillBadge");
  fill.hidden = !n;
  fill.textContent = `${n} to fill`;
  fill.title = n ? `${n} placeholder${n === 1 ? "" : "s"} in brackets still to fill` : "";

  renderChips(r.signals);
  renderTips(r);
}

/** HLT-03: one button per signal. Missing and partial ones insert their scaffold line. */
function renderChips(signals) {
  const box = clear($("#healthChips"));
  hideChipTip();
  chipFocus = Math.min(chipFocus, signals.length - 1);
  signals.forEach((s, i) => {
    const state = s.on ? "on" : s.value > 0 ? "part" : "off";
    const word = s.on ? "found" : s.value > 0 ? "partly there" : "missing";
    const full = s.chip === s.name ? s.name : `${s.chip}: ${s.name}`;
    const actionable = !s.on;
    const tip = `${full} · ${word}${actionable ? ". Click to add a line." : ""}`;
    const btn = el("button", {
      type: "button",
      class: `sig ${state}`,
      text: s.chip,
      tabindex: i === chipFocus ? "0" : "-1",
      dataset: { key: s.key },
      "aria-label": `${full}, ${word}${actionable ? `. Add a ${s.name} line` : ""}`,
      "aria-disabled": actionable ? null : "true",
      onclick: () => {
        chipFocus = i;
        if (actionable) insertScaffold(s.key);
      },
      onmouseenter: (e) => showChipTip(e.currentTarget, tip),
      onmouseleave: hideChipTip,
      onfocus: (e) => {
        chipFocus = i;
        showChipTip(e.currentTarget, tip);
      },
      onblur: hideChipTip,
    });
    box.append(btn);
  });
}

function showChipTip(btn, text) {
  const tip = $("#chipTip");
  tip.textContent = text;
  tip.hidden = false;
  const room = btn.parentElement.parentElement.clientWidth;
  tip.style.left = `${Math.max(0, Math.min(btn.offsetLeft, room - tip.offsetWidth))}px`;
}

function hideChipTip() {
  $("#chipTip").hidden = true;
}

/** Arrow keys, Home and End move between chips (one tab stop for the whole group). */
function onChipKeydown(e) {
  const buttons = $$("button", $("#healthChips"));
  const i = buttons.indexOf(document.activeElement);
  if (i < 0) return;
  const last = buttons.length - 1;
  const next = { ArrowRight: i === last ? 0 : i + 1, ArrowLeft: i === 0 ? last : i - 1, Home: 0, End: last }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  buttons[i].tabIndex = -1;
  buttons[next].tabIndex = 0;
  buttons[next].focus();
}

/** HLT-03: tips with an Add button (or Fill for placeholders). */
function renderTips(r) {
  const list = clear($("#healthTips"));
  if (!r.words) {
    list.append(el("li", {}, [icon("bulb"), el("span", { text: "Start typing. Lyra fills whatever you leave out." })]));
    return;
  }
  r.tips.forEach((tip, i) => {
    const key = r.tipKeys[i];
    const isFill = key === "placeholders";
    const action = isFill
      ? el("button", { type: "button", class: "tip-add", text: "Fill", "aria-label": "Select the first placeholder", onclick: selectFirstPlaceholder })
      : el("button", { type: "button", class: "tip-add", text: "Add", "aria-label": `Add a ${signalName(key)} line`, onclick: () => insertScaffold(key) });
    list.append(el("li", { class: isFill ? "tip-fill" : "" }, [icon("bulb"), el("span", { text: tip }), action]));
  });
}

/** HLT-03: add a scaffold line as one undoable change; Undo restores the exact text and selection. */
function insertScaffold(key) {
  const box = rough();
  const previous = box.value;
  const prevSelection = { start: box.selectionStart, end: box.selectionEnd };
  const next = applyScaffold(previous, key);
  if (!next) return;
  if (next.text.length > MAX_PROMPT_CHARS) {
    toast("The box is full, so there is no room for another line.");
    return;
  }
  setRough(next.text, { select: next.select });
  toast(`Added a ${signalName(key)} line. Type over the selected bracket.`, {
    action: "Undo",
    onAction: () => setRough(previous, { select: prevSelection }),
  });
}

function initLegend() {
  const dl = clear($("#chipLegendList"));
  for (const s of SIGNALS) {
    dl.append(el("dt", { text: s.chip }), el("dd", { text: `${s.name}. Adds: ${SCAFFOLDS[s.key].line}` }));
  }
  $("#legendBtn").addEventListener("click", (e) => {
    const legend = $("#chipLegend");
    legend.hidden = !legend.hidden;
    e.currentTarget.setAttribute("aria-expanded", String(!legend.hidden));
  });
}

// ---------- templates ----------
function initTemplates() {
  const role = getSettings().templateRole;
  segmented($("#roleSeg"), TEMPLATE_ROLES.map((r) => ({ id: r.id, label: r.label, title: r.title })), role, (v) => {
    saveSettings({ templateRole: v });
    renderTemplates(v);
  });
  renderTemplates(role);
  $("#quickToggle").addEventListener("click", () => {
    // FRG-02: an explicit choice is remembered and stops the automatic collapse.
    saveSettings({ quickStart: quickStartCollapsed(getSettings()) ? "open" : "closed" });
  });
  renderQuickStart();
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

/** FRG-02: collapsed on request, or automatically after 5 successful forges. */
function renderQuickStart() {
  const collapsed = quickStartCollapsed(getSettings());
  $("#quickStartCard").classList.toggle("collapsed", collapsed);
  const btn = $("#quickToggle");
  const label = collapsed ? "Show Quick start" : "Hide Quick start";
  btn.setAttribute("aria-expanded", String(!collapsed));
  btn.setAttribute("aria-label", label);
  btn.title = label;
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
  $("#forgeSummaryText").textContent = forgeSummary(s);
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
  // FRG-02: "Change" scrolls to the Forge settings card and focuses the selected target.
  $("#forgeSummaryChange").addEventListener("click", () => {
    $("#forgeSettingsCard").scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
    const picked = $("#targetSeg button[aria-checked='true']") || $("#targetSeg button");
    picked?.focus({ preventScroll: true });
  });
  renderForgeSettings();
}

// ---------- FRG-01 sticky bars ----------
/** Measure the sticky tabs and Forge bar so scroll-padding keeps focus targets out from under them. */
function watchStickyBars() {
  const root = document.documentElement;
  const dock = $("#forgeDock");
  const tabs = $(".tabs");
  const measure = () => {
    root.style.setProperty("--dock-h", `${dock.offsetHeight}px`);
    root.style.setProperty("--tabs-h", `${tabs.offsetHeight}px`);
  };
  new ResizeObserver(measure).observe(dock);
  new ResizeObserver(measure).observe(tabs);
  measure();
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

/**
 * The Forge button. HLT-04: with unfilled placeholders the first press shows a note (never blocks);
 * "Forge anyway" or a second press forges. FRG-02: each successful forge here counts toward the
 * Quick start auto-collapse.
 */
async function forgeFromBox({ force = false } = {}) {
  clear($("#forgeBanner"));
  const value = rough().value;
  const text = value.trim();
  if (!text) {
    showForgeError(new Error("Type a rough prompt first. Even one line is enough."), false);
    rough().focus();
    return;
  }
  const holes = findBrackets(value).length;
  if (holes && !force && noteShownFor !== value) {
    showPlaceholderNote(holes);
    noteShownFor = value;
    return;
  }
  $("#phNote").hidden = true;
  const s = getSettings();
  const entry = await runForge(
    { pass: "optimize", roughPrompt: text, targetAI: s.targetAI, mode: s.mode, requestType: s.requestType, extra: $("#extra").value.trim() },
    { button: $("#forgeBtn"), stepper: true, onError: showForgeError },
  );
  if (entry) await saveSettings({ forgeCount: (getSettings().forgeCount || 0) + 1 });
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
  initLegend();
  initTemplates();
  initForgeSettings();
  onBoxChanged();
  watchStickyBars();

  const box = rough();
  box.addEventListener("input", () => {
    onBoxChanged();
    saveDraftSoon();
  });
  box.addEventListener("keydown", onRoughKeydown);
  box.addEventListener("scroll", syncMirror);
  new ResizeObserver(syncMirror).observe(box);
  $("#healthChips").addEventListener("keydown", onChipKeydown);
  $("#extra").addEventListener("input", saveDraftSoon);
  $("#panel-forge").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      forgeFromBox();
    }
  });
  $("#forgeBtn").addEventListener("click", () => forgeFromBox());
  $("#phFillNow").addEventListener("click", () => {
    hidePlaceholderNote();
    selectFirstPlaceholder();
  });
  $("#phForgeAnyway").addEventListener("click", () => forgeFromBox({ force: true }));
  $("#pasteBtn").addEventListener("click", pasteFromClipboard);
  $("#clearBtn").addEventListener("click", clearBox);
  $("#fromPage").addEventListener("click", fromPage);
  on("settings", () => {
    renderForgeSettings();
    renderQuickStart();
  });
  on("forging", (active) => {
    $("#forgeDock").classList.toggle("forging", active);
    if (!active) setIcon($("#forgeBtn svg"), "hammer");
  });
}
