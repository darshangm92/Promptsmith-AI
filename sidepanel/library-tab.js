// Library tab: every optimized prompt, newest first. Search, star filter, star / copy / delete
// (with Undo), open in Result, export JSON or Markdown, and clear unstarred (with Undo).

import { STORE, targetLabel } from "../shared/constants.js";
import { scoreTone } from "../shared/analyzer.js";
import { filledPrompt } from "../shared/result.js";
import { getProvider } from "../shared/providers.js";
import {
  el, $, clear, icon, toast, timeAgo, copyText, downloadFile, switchTab, setSegmented, wireSegmentedKeys,
  getHistory, setHistory, setCurrentEntry, emit,
} from "./ui.js";

let history = [];
let filter = "all";
let query = "";

function titleOf(entry) {
  const first = String(entry.input?.roughPrompt || "").trim().split("\n")[0].slice(0, 120) || "(empty prompt)";
  return entry.pass === "refine" ? `↻ ${entry.input.refinement}: ${first}` : first;
}

function sublineOf(entry) {
  const parts = [
    targetLabel(entry.input?.targetAI),
    entry.result?.mode,
    entry.result?.requestType,
    `${getProvider(entry.meta?.provider)?.label || entry.meta?.provider || ""} ${entry.meta?.model || ""}`.trim(),
    timeAgo(entry.createdAt),
  ];
  return parts.filter(Boolean).join(" · ");
}

function matches(entry) {
  if (filter === "starred" && !entry.starred) return false;
  if (!query) return true;
  const hay = [entry.input?.roughPrompt, entry.result?.optimizedPrompt, entry.input?.targetAI, entry.meta?.model, entry.result?.requestType, entry.input?.refinement]
    .join("\n").toLowerCase();
  return hay.includes(query);
}

async function save(list) {
  history = list;
  await setHistory(list);
}

async function open(entry) {
  await setCurrentEntry(entry);
  emit("entry", entry);
  switchTab("result");
}

async function toggleStar(entry) {
  const list = history.map((e) => (e.id === entry.id ? { ...e, starred: !e.starred } : e));
  await save(list);
  const current = (await chrome.storage.local.get(STORE.CURRENT))[STORE.CURRENT];
  if (current?.id === entry.id) await setCurrentEntry({ ...current, starred: !entry.starred });
  render();
}

async function remove(entry) {
  const index = history.findIndex((e) => e.id === entry.id);
  if (index < 0) return;
  const list = history.filter((e) => e.id !== entry.id);
  await save(list);
  render();
  toast("Deleted from the Library.", {
    action: "Undo",
    onAction: async () => {
      const again = [...history];
      again.splice(Math.min(index, again.length), 0, entry);
      await save(again);
      render();
    },
  });
}

function item(entry) {
  const after = entry.scores?.after?.score ?? 0;
  const node = el("div", { class: "lib-item", role: "button", tabindex: "0", "aria-label": `Open: ${titleOf(entry)}` }, [
    el("div", { class: `score-tile tone-${scoreTone(after)}`, title: `Health ${after}/100`, text: String(after) }),
    el("div", { class: "lib-main" }, [
      el("div", { class: "lib-title", title: titleOf(entry), text: titleOf(entry) }),
      el("div", { class: "lib-sub", text: sublineOf(entry) }),
    ]),
    el("div", { class: "lib-actions" }, [
      el("button", {
        class: `icon-btn star-btn ${entry.starred ? "on" : ""}`, type: "button", "aria-pressed": String(!!entry.starred),
        "aria-label": entry.starred ? "Unstar" : "Star", title: entry.starred ? "Unstar" : "Star to keep forever",
        onclick: (e) => { e.stopPropagation(); toggleStar(entry); },
      }, [icon("star")]),
      el("button", {
        class: "icon-btn", type: "button", "aria-label": "Copy prompt", title: "Copy prompt",
        onclick: async (e) => { e.stopPropagation(); toast((await copyText(filledPrompt(entry))) ? "Copied to your clipboard." : "Couldn't copy."); },
      }, [icon("copy")]),
      el("button", {
        class: "icon-btn", type: "button", "aria-label": "Delete", title: "Delete",
        onclick: (e) => { e.stopPropagation(); remove(entry); },
      }, [icon("trash")]),
    ]),
  ]);
  node.addEventListener("click", () => open(entry));
  node.addEventListener("keydown", (e) => {
    if (e.target === node && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      open(entry);
    }
  });
  return node;
}

function render() {
  const list = clear($("#libList"));
  const shown = history.filter(matches);
  for (const entry of shown) list.append(item(entry));
  $("#libCount").textContent = `${shown.length} of ${history.length}`;
  $("#libEmpty").hidden = history.length > 0;
  if (history.length && !shown.length) {
    list.append(el("p", { class: "muted", style: { "text-align": "center" }, text: filter === "starred" && !query ? "No starred prompts yet. Tap the star on a result to keep it." : "No prompts match your search." }));
  }
  for (const id of ["exportJson", "exportMd", "clearUnstarred"]) $(`#${id}`).disabled = !history.length;
}

function exportJson() {
  downloadFile(`promptsmith-library-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(history, null, 2), "application/json");
}

function exportMarkdown() {
  const parts = ["# PromptSmith AI library", ""];
  for (const e of history) {
    parts.push(`## ${titleOf(e)}`, "", `${sublineOf(e)} · health ${e.scores?.before?.score ?? 0} → ${e.scores?.after?.score ?? 0}${e.starred ? " · starred" : ""}`, "");
    parts.push("### Optimized prompt", "", "```text", filledPrompt(e), "```", "", "### Original", "", "```text", e.input?.roughPrompt || "", "```", "");
  }
  downloadFile(`promptsmith-library-${new Date().toISOString().slice(0, 10)}.md`, parts.join("\n"));
}

async function clearUnstarred() {
  const before = [...history];
  const kept = history.filter((e) => e.starred);
  if (kept.length === before.length) {
    toast("Nothing to clear. Every prompt here is starred.");
    return;
  }
  await save(kept);
  render();
  toast(`Cleared ${before.length - kept.length} unstarred prompts.`, {
    action: "Undo",
    onAction: async () => {
      await save(before);
      render();
    },
  });
}

export async function initLibrary() {
  history = await getHistory();
  render();
  $("#libSearch").addEventListener("input", (e) => {
    query = e.target.value.trim().toLowerCase();
    render();
  });
  const seg = $("#libFilter");
  wireSegmentedKeys(seg);
  for (const b of seg.querySelectorAll("button")) {
    b.addEventListener("click", () => {
      filter = b.dataset.value;
      setSegmented(seg, filter);
      render();
    });
  }
  $("#exportJson").addEventListener("click", exportJson);
  $("#exportMd").addEventListener("click", exportMarkdown);
  $("#clearUnstarred").addEventListener("click", clearUnstarred);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[STORE.HISTORY]) return;
    history = changes[STORE.HISTORY].newValue || [];
    render();
  });
  // Keep "5 min ago" fresh while the panel stays open.
  setInterval(() => { if (!$("#panel-library").hidden) render(); }, 60000);
}
