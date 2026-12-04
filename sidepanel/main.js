// Panel entry point. Starts modules in order (theme, settings, engine, forge, result, library),
// each in its own try/catch so one failure shows a toast instead of a blank panel.

import { STORE } from "../shared/constants.js";
import { $, $$, toast, switchTab, loadSettings, watchSettings, initTheme } from "./ui.js";
import { initEngine } from "./engine.js";
import { initForge, setRough } from "./forge.js";
import { watchPending } from "./page.js";
import { initResult } from "./result-tab.js";
import { initLibrary } from "./library-tab.js";
import { initSettings } from "./settings-tab.js";

async function start(name, fn) {
  try {
    await fn();
  } catch (err) {
    console.error(`PromptSmith: ${name} failed to start`, err);
    toast(`Part of the panel (${name}) didn't load. Reopen the panel to try again.`, { tone: "bad" });
  }
}

function initTabs() {
  const tabs = $$(".tab");
  for (const tab of tabs) tab.addEventListener("click", () => switchTab(tab.dataset.tab));
  $(".tabs").addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const i = tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
    let next = i;
    if (e.key === "ArrowRight") next = (i + 1) % tabs.length;
    if (e.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = tabs.length - 1;
    switchTab(tabs[next].dataset.tab, { focus: true });
  });
}

async function checkInterrupted() {
  const data = await chrome.storage.session.get(STORE.JOB);
  if (data[STORE.JOB]?.state === "interrupted") {
    await chrome.storage.session.remove(STORE.JOB);
    toast("The request was interrupted. Try again.", { tone: "bad" });
  }
}

async function main() {
  $("#version").textContent = `v${chrome.runtime.getManifest().version}`;
  initTabs();
  await start("theme", initTheme);
  await start("settings", loadSettings);
  watchSettings();
  await start("engine", initEngine);
  await start("forge", initForge);
  await start("result", initResult);
  await start("library", initLibrary);
  await start("settings tab", initSettings);
  await start("page handoff", () =>
    watchPending(
      (text, kind) => {
        switchTab("forge");
        setRough(text);
        toast(kind === "selection" ? "Loaded your selection. Ready to forge." : "Grabbed the text box. Ready to forge.");
      },
      (err) => toast(err.message, { tone: "bad" }),
    ),
  );
  await start("job check", checkInterrupted);
}

main();
