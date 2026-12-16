// Result tab: empty state, Lyra's clarifying questions (needs_input), and the optimized view with
// the prompt with highlighted placeholders, fill-in, slots, local checks,
// refine and test drive. All model text is rendered with textContent through el().

import { STORE, REFINEMENTS, JOB_KIND, targetLabel } from "../shared/constants.js";
import { checkPrompt } from "../shared/checks.js";
import { placeholderRegex, filledPrompt, unfilledPlaceholders } from "../shared/result.js";
import { formatCost } from "../shared/pricing.js";
import { getProvider } from "../shared/providers.js";
import {
  el, $, clear, icon, toast, toastError, busy, banner, errorBanner, switchTab, currentTab, on, getSettings,
  wordsAndTokens, fmtNum, copyText, downloadFile, getCurrentEntry, getHistory, saveEntryChanges,
} from "./ui.js";
import { runForge } from "./forge.js";
import { runJob } from "./job.js";
import { insertIntoActiveTab, openAndFill } from "./page.js";

const CHAT_SITES = [
  { name: "ChatGPT", url: "https://chatgpt.com/" },
  { name: "Claude", url: "https://claude.ai/new" },
  { name: "Gemini", url: "https://gemini.google.com/app" },
  { name: "Microsoft Copilot", url: "https://copilot.microsoft.com/" },
  { name: "Perplexity", url: "https://www.perplexity.ai/" },
  { name: "DeepSeek", url: "https://chat.deepseek.com/" },
  { name: "Mistral Le Chat", url: "https://chat.mistral.ai/chat" },
  { name: "Grok", url: "https://grok.com/" },
];

let entry = null;
let showOriginal = false;
const testRuns = new Map(); // entry id -> {optimized, original, view}

const root = () => $("#resultRoot");

// ---------- safe mini Markdown renderer (DOM nodes only) ----------

function inline(text) {
  const out = [];
  for (const part of String(text).split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/)) {
    if (!part) continue;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) out.push(el("strong", { text: part.slice(2, -2) }));
    else if (part.startsWith("`") && part.endsWith("`") && part.length > 2) out.push(el("code", { text: part.slice(1, -1) }));
    else out.push(document.createTextNode(part));
  }
  return out;
}

export function renderMarkdown(text) {
  const box = el("div", { class: "md" });
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  let para = [];
  let list = null;
  const flush = () => {
    if (para.length) box.append(el("p", {}, inline(para.join(" "))));
    para = [];
  };
  const closeList = () => {
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*```(\S*)/.exec(line);
    if (fence) {
      flush();
      closeList();
      const code = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      box.append(el("pre", {}, [el("code", { text: code.join("\n") })]));
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      closeList();
      box.append(el(`h${Math.min(4, heading[1].length)}`, {}, inline(heading[2])));
      continue;
    }
    const ul = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      flush();
      const tag = ul ? "ul" : "ol";
      if (!list || list.tagName.toLowerCase() !== tag) {
        list = el(tag);
        box.append(list);
      }
      list.append(el("li", {}, inline((ul || ol)[1])));
      continue;
    }
    if (!line.trim()) {
      flush();
      closeList();
      continue;
    }
    closeList();
    para.push(line.trim());
  }
  flush();
  return box;
}

// ---------- shared bits ----------

function card(cls, children) {
  return el("div", { class: `card ${cls || ""}`.trim() }, children);
}

function collapsible(title, meta, open, body) {
  return el("details", { class: "card collapsible", open: !!open }, [
    el("summary", { class: "card-summary" }, [
      el("span", { class: "card-title", text: title }),
      el("span", { class: "summary-meta", text: meta || "" }),
      icon("chevron", "chev"),
    ]),
    el("div", { class: "collapsible-body" }, body),
  ]);
}

function metaLine(meta) {
  if (!meta) return "";
  const cfg = getProvider(meta.provider);
  const secs = (meta.durationMs / 1000).toFixed(1);
  const cost = meta.provider === "ollama" ? "free (local)" : meta.cost === null || meta.cost === undefined ? "price n/a" : formatCost(meta.cost);
  return `${cfg?.label || meta.provider} · ${meta.model} · ${secs} s · ${fmtNum(meta.inputTokens)} in / ${fmtNum(meta.outputTokens)} out tokens · ${cost}`;
}

async function persist() {
  await saveEntryChanges(entry);
}

// ---------- empty ----------

function renderEmpty() {
  const steps = [
    "Type a rough idea on the Forge tab, or pick a quick-start template.",
    "Press Forge (or Ctrl + Enter). Lyra diagnoses, slots, builds and verifies.",
    "Copy the result or open it straight in ChatGPT, Claude or Gemini.",
  ];
  root().append(card("", [
    el("div", { class: "empty" }, [
      el("div", { class: "empty-icon" }, [icon("sparkles")]),
      el("p", { class: "empty-title", text: "Nothing forged yet" }),
      el("p", { class: "muted", text: "Hello! I'm Lyra, your prompt optimizer. Give me a rough prompt and I'll turn it into a precise one." }),
      el("ol", { class: "empty-steps" }, steps.map((s, i) => el("li", {}, [el("span", { class: "num-badge", text: String(i + 1) }), el("span", { text: s })]))),
      el("button", { class: "btn btn-primary", type: "button", onclick: () => { switchTab("forge"); $("#rough").focus(); } }, [icon("hammer"), el("span", { text: "Start forging" })]),
    ]),
  ]));
}

// ---------- needs_input ----------

function renderQuestions() {
  const r = entry.result;
  const answers = r.questions.map((q, i) => el("textarea", { class: "input textarea-sm", maxlength: "1000", placeholder: "Your answer (optional)", rows: "2", "aria-label": `Answer to question ${i + 1}` }));
  const errorArea = el("div", { class: "banner-area" });
  const cards = r.questions.map((q, i) => {
    const chips = el("div", { class: "suggestions" });
    for (const s of q.suggestions) {
      chips.append(el("button", {
        class: "suggestion", type: "button", text: s,
        onclick: (e) => {
          answers[i].value = s;
          for (const c of chips.children) c.classList.toggle("picked", c === e.currentTarget);
        },
      }));
    }
    const why = [q.slot, q.why].filter(Boolean).join(": ");
    return card("q-card", [
      el("div", { class: "q-head" }, [
        el("span", { class: "num-badge", text: String(i + 1) }),
        el("div", {}, [el("div", { class: "q-text", text: q.question }), why ? el("div", { class: "q-why", text: why }) : null]),
      ]),
      q.suggestions.length ? chips : null,
      answers[i],
    ]);
  });

  const onError = (err) => {
    clear(errorArea).append(errorBanner(err));
  };
  const cont = el("button", { class: "btn btn-primary", type: "button" }, [icon("hammer"), el("span", { text: "Continue forging" })]);
  const defaults = el("button", { class: "btn btn-ghost", type: "button" }, [icon("wand"), el("span", { text: "Use defaults" })]);
  cont.addEventListener("click", () => {
    clear(errorArea);
    runForge({
      pass: "answers",
      parentId: entry.id,
      roughPrompt: entry.input.roughPrompt,
      targetAI: entry.input.targetAI,
      mode: "DETAIL",
      requestType: entry.input.requestType,
      extra: entry.input.extra,
      answers: r.questions.map((q, i) => ({ question: q.question, answer: answers[i].value.trim() })),
    }, { button: cont, onError });
  });
  defaults.addEventListener("click", () => {
    clear(errorArea);
    runForge({ ...entry.input, pass: "optimize", mode: "BASIC", answers: [], refinement: "" }, { button: defaults, busyLabel: "Forging with defaults…", onError });
  });

  root().append(
    card("hero", [
      el("h2", { class: "card-title" }, [icon("sparkles"), el("span", { text: "Lyra needs a few details" })]),
      r.modeNote ? el("p", { class: "mode-note", text: r.modeNote }) : null,
      el("p", { class: "muted small-text", text: "Answer what you can. Blank answers get a stated smart default." }),
    ]),
    ...cards,
    errorArea,
    el("div", { class: "row" }, [cont, defaults]),
  );
}

// ---------- optimized ----------

function promptPre() {
  const pre = el("pre", { class: "prompt-pre", tabindex: "0", role: "region", "aria-label": showOriginal ? "Your original" : "Optimized prompt" });
  if (showOriginal) {
    pre.textContent = entry.input.roughPrompt;
    return pre;
  }
  const text = entry.result.optimizedPrompt;
  const re = placeholderRegex(entry.result.placeholders);
  const filled = entry.filled || {};
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) pre.append(document.createTextNode(text.slice(last, m.index)));
    const value = String(filled[m[0]] || "").trim();
    pre.append(el("mark", { class: value ? "ph filled" : "ph", title: value ? `${m[0]} (filled)` : "Placeholder: fill it in below", text: value || m[0] }));
    last = m.index + m[0].length;
  }
  if (last < text.length) pre.append(document.createTextNode(text.slice(last)));
  return pre;
}

function downloadMarkdown() {
  const r = entry.result;
  const lines = [
    "# Optimized prompt", "", filledPrompt(entry), "",
    "## Placeholders to fill", "",
    ...(r.placeholders?.length ? r.placeholders.map((p) => `- ${p}${entry.filled?.[p] ? `: ${entry.filled[p]}` : ""}`) : ["None"]), "",
    "## What changed", "", ...(r.whatChanged?.length ? r.whatChanged.map((w) => `- ${w}`) : ["- (not listed)"]), "",
    "## Pro tip", "", r.proTip || "(none)", "",
    "## Original rough prompt", "", entry.input.roughPrompt, "",
    "---", `Forged with PromptSmith AI (Lyra v3) for ${targetLabel(entry.input.targetAI)} on ${new Date(entry.createdAt).toLocaleString()}.`, "",
  ];
  const slug = entry.input.roughPrompt.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "prompt";
  downloadFile(`promptsmith-${slug}.md`, lines.join("\n"));
}

function openMenu(anchor) {
  const wrap = anchor.parentElement;
  const existing = wrap.querySelector(".menu");
  if (existing) {
    existing.remove();
    anchor.setAttribute("aria-expanded", "false");
    return;
  }
  const menu = el("div", { class: "menu", role: "menu" });
  const close = () => {
    menu.remove();
    anchor.setAttribute("aria-expanded", "false");
    document.removeEventListener("click", outside, true);
  };
  const outside = (e) => {
    if (!wrap.contains(e.target)) close();
  };
  for (const site of CHAT_SITES) {
    menu.append(el("button", {
      type: "button", role: "menuitem",
      onclick: async () => {
        close();
        const text = filledPrompt(entry);
        await copyText(text);
        toast(`Opening ${site.name}. The prompt is on your clipboard too.`);
        try {
          const placed = await openAndFill(site.url, text);
          toast(placed ? `Prompt placed in ${site.name}. Review it and press Enter.` : `Couldn't fill ${site.name} automatically. Press Ctrl+V in its chat box.`);
        } catch (err) {
          toastError(err);
        }
      },
    }, [icon("external"), el("span", { text: site.name })]));
  }
  menu.addEventListener("keydown", (e) => {
    const items = [...menu.querySelectorAll("button")];
    const i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    if (e.key === "Escape") { close(); anchor.focus(); }
  });
  wrap.append(menu);
  anchor.setAttribute("aria-expanded", "true");
  document.addEventListener("click", outside, true);
  menu.querySelector("button").focus();
}

// HLT-05: identify the result by its settings and engine.
function heroCard() {
  const r = entry.result;
  const badges = [
    el("span", { class: "badge badge-grad", text: r.mode }),
    r.requestType ? el("span", { class: "badge", text: r.requestType }) : null,
    el("span", { class: "badge", text: `for ${targetLabel(entry.input.targetAI)}` }),
    entry.pass === "refine" ? el("span", { class: "badge", title: entry.input.refinement, text: `refined: ${entry.input.refinement}` }) : null,
    entry.starred ? el("span", { class: "badge tone-warn", text: "★ starred" }) : null,
  ];
  return card("hero", [
    el("div", { class: "badges" }, badges),
    r.modeNote ? el("p", { class: "mode-note", text: r.modeNote }) : null,
    el("div", { class: "meta-line", text: metaLine(entry.meta) }),
    ...(entry.meta?.warnings || []).map((w) => banner(w, "warn")),
  ]);
}

// CHK-01: select across text nodes, including highlighted placeholder values.
function selectFinding(pre, { start, text }) {
  const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let offset = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const end = offset + node.length;
    if (offset <= start && start < end) range.setStart(node, start - offset);
    if (start + text.length <= end) {
      range.setEnd(node, start + text.length - offset);
      pre.focus({ preventScroll: true });
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      pre.scrollTop += range.getBoundingClientRect().top - pre.getBoundingClientRect().top - pre.clientHeight / 2;
      pre.scrollIntoView({ block: "center" });
      return;
    }
    offset = end;
  }
}

// CHK-01: switch the view without re-rendering other cards or clearing unsaved edits.
function promptCard() {
  const star = el("button", {
    class: `icon-btn star-btn ${entry.starred ? "on" : ""}`, type: "button",
    "aria-pressed": String(!!entry.starred), "aria-label": entry.starred ? "Unstar" : "Star", title: entry.starred ? "Unstar" : "Star to keep forever",
    onclick: async () => {
      entry.starred = !entry.starred;
      await persist();
      render();
    },
  }, [icon("star")]);

  const copyBtn = el("button", { class: "btn btn-primary small", type: "button" }, [icon("copy"), el("span", { text: "Copy" })]);
  copyBtn.addEventListener("click", async () => {
    toast((await copyText(filledPrompt(entry))) ? "Copied to your clipboard." : "Couldn't copy. Select the text and press Ctrl+C.");
  });
  const insertBtn = el("button", { class: "btn small", type: "button" }, [icon("insert"), el("span", { text: "Insert in page" })]);
  insertBtn.addEventListener("click", async () => {
    const restore = busy(insertBtn, "Inserting…");
    try {
      await copyText(filledPrompt(entry));
      await insertIntoActiveTab(filledPrompt(entry));
      toast("Inserted into the page. Review it and press Enter.");
    } catch (err) {
      toastError(err);
    } finally {
      restore();
    }
  });
  const openBtn = el("button", { class: "btn small", type: "button", "aria-haspopup": "menu", "aria-expanded": "false" }, [icon("external"), el("span", { text: "Open in ▾" })]);
  openBtn.addEventListener("click", () => openMenu(openBtn));
  const dlBtn = el("button", { class: "btn small", type: "button", onclick: downloadMarkdown }, [icon("download"), el("span", { text: "Download" })]);

  let pre = promptPre();
  const title = el("span", { text: showOriginal ? "Your original" : "Optimized prompt" });
  const stats = el("span", { class: "muted small-text", text: wordsAndTokens(showOriginal ? entry.input.roughPrompt : filledPrompt(entry)) });
  const toggle = el("label", { class: "switch" }, [
    el("input", {
      type: "checkbox", role: "switch", checked: showOriginal,
      onchange: (e) => {
        showOriginal = e.target.checked;
        const next = promptPre();
        pre.replaceWith(next);
        pre = next;
        title.textContent = showOriginal ? "Your original" : "Optimized prompt";
        stats.textContent = wordsAndTokens(showOriginal ? entry.input.roughPrompt : filledPrompt(entry));
      },
    }),
    el("span", { class: "track" }),
    el("span", { text: "Show my original" }),
  ]);

  const node = card("", [
    el("div", { class: "card-head" }, [el("h2", { class: "card-title" }, [icon("sparkles"), title]), star]),
    el("div", { class: "prompt-actions" }, [copyBtn, insertBtn, el("div", { class: "menu-wrap" }, [openBtn]), dlBtn]),
    pre,
    el("div", { class: "card-foot" }, [toggle, stats]),
  ]);
  function select(finding) {
    if (showOriginal !== (finding.kind === "dropped")) toggle.querySelector("input").click();
    selectFinding(pre, finding);
  }
  return { node, select };
}

function placeholdersCard() {
  const list = entry.result.placeholders || [];
  if (!list.length) return null;
  const inputs = list.map((p, i) => el("input", { class: "input", id: `ph-${i}`, type: "text", maxlength: "500", value: entry.filled?.[p] || "", placeholder: "Type the real value" }));
  const apply = async () => {
    const filled = {};
    list.forEach((p, i) => {
      const v = inputs[i].value.trim();
      if (v) filled[p] = v;
    });
    entry.filled = filled;
    await persist();
    render();
    toast(Object.keys(filled).length ? "Applied. Copy, Insert, Open in, Download, Refine and Test drive use these values." : "Cleared the placeholder values.");
  };
  for (const input of inputs) input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); apply(); } });
  return card("", [
    el("h2", { class: "card-title" }, [icon("wand"), el("span", { text: `Fill the placeholders (${list.length})` })]),
    el("div", { class: "ph-list" }, list.map((p, i) => el("div", { class: "field ph-field" }, [el("label", { for: `ph-${i}`, text: p }), inputs[i]]))),
    el("button", { class: "btn btn-primary small", type: "button", onclick: apply }, [icon("check"), el("span", { text: "Apply to prompt" })]),
  ]);
}

function whatChangedCard() {
  const r = entry.result;
  const items = [...(r.whatChanged || [])];
  if (entry.pass === "refine" && r.changedSections?.length) items.unshift(`Changed: ${r.changedSections.join(", ")}`);
  if (!items.length) return null;
  return card("", [
    el("h2", { class: "card-title" }, [icon("check"), el("span", { text: "What changed" })]),
    el("ul", { class: "bullets" }, items.map((t) => el("li", { text: t }))),
  ]);
}

// CHK-01: keep the source of each slot readable without relying on its colour.
function slotsCard() {
  const slots = entry.result.slots;
  if (!slots?.length) return null;
  const count = (s) => slots.filter((x) => x.status === s).length;
  const summary = `${count("filled")} filled · ${count("defaulted")} default · ${count("placeholder")} placeholder`;
  return collapsible("CO-STAR slots", summary, getSettings().showDetails, [
    el("div", { class: "legend" }, [el("span", { class: "l-filled", text: "From your input" }), el("span", { class: "l-defaulted", text: "Smart default" }), el("span", { class: "l-placeholder", text: "Placeholder" })]),
    el("div", { class: "slot-grid" }, slots.map((s) => el("div", { class: `slot ${s.status}`, title: s.status }, [
      el("div", { class: "slot-name" }, [s.slot, el("small", { text: s.status })]),
      el("div", { class: "slot-value", text: s.value }),
    ]))),
  ]);
}

// CHK-01: a declared default is information, not an invented-fact warning.
function findingRow(finding, select) {
  const { kind, text, source, declared } = finding;
  const original = kind === "dropped";
  const label = {
    added: declared ? "Lyra's default" : "Not from you",
    dropped: original && source !== "original" ? `Missing from the prompt (from your ${source})` : "Missing from the prompt",
    unfilled: "Still to fill",
    style: /^think/i.test(text) ? "Consider removing this reasoning instruction" : "Consider removing this emphasis",
  }[kind];
  const action = original ? "Show in original" : "Show in prompt";
  return el("li", {}, [
    el("div", {}, [el("strong", { text: label }), " ", el("code", { text }),
      kind === "added" && !declared ? ". Confirm or remove it." : null]),
    original && source !== "original" ? null : el("button", {
      type: "button", class: "btn small", text: action, "aria-label": `${action}: ${text}`,
      onclick: () => select(finding),
    }),
  ]);
}

// CHK-01: only older refinements need to read the Library.
function checksCard(select) {
  const current = entry;
  const box = card("checks", [el("h2", { class: "card-title", text: "Checks" })]);
  function show(history) {
    const { findings, complete } = checkPrompt(current, history);
    if (!complete) box.append(el("p", { text: "An earlier version is unavailable. The check for added facts was skipped." }));
    if (findings.length) {
      box.append(el("ul", { class: "findings" }, findings.map((f) => findingRow(f, select))));
    } else if (complete) {
      box.append(el("p", { text: "No issues found by 4 local checks" }));
    }
  }
  if (current.pass === "refine" && !current.checkContext) getHistory().then(show, () => show([]));
  else show([]);
  return box;
}

function proTipCard() {
  if (!entry.result.proTip) return null;
  return card("protip", [icon("bulb"), el("div", {}, [el("strong", { text: "Pro tip" }), el("p", { text: entry.result.proTip })])]);
}

function diagnosisCard() {
  const r = entry.result;
  const lines = [];
  if (r.diagnosis?.intent) lines.push(el("p", { text: r.diagnosis.intent }));
  for (const g of r.diagnosis?.gaps || []) lines.push(el("p", { class: "hint", text: `Gap: ${g}` }));
  for (const a of r.assumptions || []) lines.push(el("p", { class: "hint", text: `Assumed: ${a}` }));
  if (!lines.length) return null;
  return collapsible("Diagnosis & assumptions", "", false, lines);
}

function refineCard() {
  const errorArea = el("div", { class: "banner-area" });
  const input = el("input", { class: "input grow", type: "text", maxlength: "1000", placeholder: "Or say how to change it, e.g. target Jest instead", "aria-label": "Refinement" });
  const go = el("button", { class: "btn btn-primary", type: "button" }, [icon("wand"), el("span", { text: "Refine" })]);
  const run = (text, button) => {
    const refinement = String(text || "").trim();
    if (!refinement) {
      input.focus();
      return;
    }
    clear(errorArea);
    runForge({ pass: "refine", parentId: entry.id, roughPrompt: entry.input.roughPrompt, refinement }, {
      button, busyLabel: "Refining…", onError: (err) => clear(errorArea).append(errorBanner(err)),
    });
  };
  go.addEventListener("click", () => run(input.value, go));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); run(input.value, go); } });
  return card("", [
    el("h2", { class: "card-title" }, [icon("wand"), el("span", { text: "Refine" })]),
    el("div", { class: "refine-chips" }, REFINEMENTS.map((r) => {
      const chip = el("button", { class: "chip-btn", type: "button" }, [el("span", { text: r })]);
      chip.addEventListener("click", () => run(r, chip));
      return chip;
    })),
    el("div", { class: "row" }, [input, go]),
    errorArea,
  ]);
}

function testDriveCard() {
  const unfilled = unfilledPlaceholders(entry);
  const includeOriginal = el("input", { type: "checkbox", role: "switch", checked: true });
  const runBtn = el("button", { class: "btn btn-primary", type: "button" }, [icon("play"), el("span", { text: "Run test drive" })]);
  const output = el("div", { class: "td-area" });
  const draw = () => {
    clear(output);
    const runs = testRuns.get(entry.id);
    if (!runs) return;
    const view = runs.view;
    const current = runs[view];
    const seg = el("div", { class: "segmented small", role: "radiogroup", "aria-label": "Which answer" }, ["optimized", "original"].map((k) =>
      el("button", {
        type: "button", role: "radio", "aria-checked": String(view === k), disabled: !runs[k],
        text: k === "optimized" ? "Optimized" : "Original",
        onclick: () => { runs.view = k; draw(); },
      })));
    output.append(seg);
    if (!current) return;
    if (!current.ok) {
      output.append(banner(current.error, "bad"));
      return;
    }
    const meta = [`${(current.durationMs / 1000).toFixed(1)} s`, `${fmtNum(current.outputTokens)} output tokens`, entry.meta?.provider === "ollama" ? "free (local)" : current.cost === null ? "price n/a" : formatCost(current.cost)];
    if (current.truncated) meta.push("cut off at max tokens");
    output.append(el("div", { class: "meta-line", text: meta.join(" · ") }), el("div", { class: "td-output" }, [renderMarkdown(current.text)]));
  };
  runBtn.addEventListener("click", async () => {
    const restore = busy(runBtn, "Running…");
    try {
      const result = await runJob(JOB_KIND.TEST_DRIVE, {
        prompt: filledPrompt(entry), original: entry.input.roughPrompt, includeOriginal: includeOriginal.checked,
      });
      testRuns.set(entry.id, { optimized: result.optimized, original: result.original, view: result.optimized?.ok ? "optimized" : "original" });
      draw();
    } catch (err) {
      clear(output).append(errorBanner(err));
    } finally {
      restore();
    }
  });
  draw();
  return card("", [
    el("h2", { class: "card-title" }, [icon("play"), el("span", { text: "Test drive" })]),
    el("p", { class: "muted small-text", text: "Run the prompt on your current engine and compare answers. This uses tokens on your key." }),
    el("label", { class: "switch" }, [includeOriginal, el("span", { class: "track" }), el("span", { text: "Also run my original prompt" })]),
    unfilled.length ? banner(`${unfilled.length} placeholder${unfilled.length === 1 ? " is" : "s are"} still unfilled, so the answer may be generic.`, "warn") : null,
    runBtn,
    output,
  ]);
}

function renderOptimized() {
  const prompt = promptCard();
  root().append(...[
    heroCard(), prompt.node, checksCard(prompt.select), placeholdersCard(), whatChangedCard(), slotsCard(),
    proTipCard(), diagnosisCard(), refineCard(), testDriveCard(),
  ].filter(Boolean));
}

// ---------- entry points ----------

function render() {
  const scrollY = window.scrollY;
  clear(root());
  if (!entry) renderEmpty();
  else if (entry.result?.status === "needs_input") renderQuestions();
  else renderOptimized();
  window.scrollTo(0, scrollY);
}

/** Show an entry (from a fresh forge or the Library). */
export function showEntry(next, { fresh = false } = {}) {
  const changed = !entry || !next || entry.id !== next.id;
  entry = next;
  if (changed) showOriginal = false;
  if (changed) {
    clear(root());
    if (!entry) renderEmpty();
    else if (entry.result?.status === "needs_input") renderQuestions();
    else renderOptimized();
    window.scrollTo(0, 0);
  } else {
    render();
  }
  if (fresh && currentTab() !== "result") $(".tab-dot").hidden = false;
}

export async function initResult() {
  showEntry(await getCurrentEntry());
  on("entry", (e) => showEntry(e, { fresh: true }));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[STORE.CURRENT]) return;
    const next = changes[STORE.CURRENT].newValue || null;
    if (next && entry && next.id === entry.id) {
      entry = next;
      return;
    }
    showEntry(next, { fresh: true });
  });
}
