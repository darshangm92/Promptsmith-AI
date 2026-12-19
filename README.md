# PromptSmith AI

**Forge precision prompts.** PromptSmith AI 1.2.0 is a Chrome side-panel extension for drafting prompts for ChatGPT, Claude, Gemini and coding agents. Choose the provider that rewrites your request and the target AI you plan to use. These can be different.

Bring your own provider key or use Ollama locally. The panel checks for details you may want to review. In [one local evaluation](#local-evaluation), the rewritten prompt lost more often than it won. Review the rewrite before using it.

<table>
  <tr>
    <td><img src="docs/guide/images/04-forge-top.png" alt="Forge tab with a rough prompt, drafting tips and a detail count" width="260"></td>
    <td><img src="docs/guide/images/13-result-top.png" alt="Result tab with a highlighted placeholder in the optimized prompt" width="260"></td>
    <td><img src="docs/guide/images/16-library.png" alt="Library tab with saved prompts" width="260"></td>
  </tr>
  <tr>
    <td align="center"><b>Forge</b> a draft</td>
    <td align="center">Review the <b>Result</b></td>
    <td align="center">Reopen from the <b>Library</b></td>
  </tr>
</table>

📘 **New here? Read the illustrated [User Guide (PDF)](PromptSmith-AI-Guide.pdf).** It covers every screen, with screenshots, and shows where the code for each one lives.

---

## Contents

- [Install](#install)
- [Quick tour](#quick-tour)
- [Features](#features)
- [Quick start templates by role](#quick-start-templates-by-role)
- [Shortcuts](#shortcuts)
- [Providers](#providers)
- [Privacy](#privacy)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [Author](#author)
- [License](#license)

## Install

PromptSmith AI isn't on the Chrome Web Store yet. You install it from this repository as an "unpacked" extension, which takes about two minutes.

Use Google Chrome 116 or newer. The extension loads directly from the project folder.

### 1. Download the code

**Option A: ZIP (no tools needed)**

1. On this page, click the green **Code** button, then **Download ZIP**.
2. Unzip it somewhere you'll keep it, for example `Documents\Promptsmith-AI`. Chrome loads the extension from this folder, so don't delete it afterwards.

**Option B: Git**

```bash
git clone https://github.com/darshangm92/Promptsmith-AI.git
```

### 2. Load it in Chrome

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the folder that contains `manifest.json`. If you used the ZIP, that's the inner `Promptsmith-AI-main` folder.
4. Click the puzzle-piece icon in the toolbar and **pin** PromptSmith AI.
5. Click its icon, or press **Alt+Shift+P**, to open the side panel.

### 3. Configure an engine

1. For the default Groq engine, create a key at [console.groq.com/keys](https://console.groq.com/keys). For other choices, including local use without a key, see below.
2. In the panel, open **Settings**, paste the key into **Groq API key** and click **Save**.
3. PromptSmith tests the key straight away and loads your model list. The pill in the header turns green.

That's it. Go to the **Forge** tab, type something rough like *"write playwright tests for our login page"* and press **Forge prompt**.

<details>
<summary><b>Optional: other providers and Ollama (local, free)</b></summary>

- **Other providers.** Open **Settings › More providers**, paste a key and click **Save**. Then pick the provider in the **Engine** card on the Forge tab.
- **Ollama (runs on your machine, no key).**
  1. Install [Ollama](https://ollama.com/download) and pull a model: `ollama pull llama3.2`
  2. Let the extension talk to it: set the environment variable `OLLAMA_ORIGINS=chrome-extension://*`, then quit and restart Ollama.
  3. Pick **Ollama (local)** in the Engine card. **Settings › Ollama › Test connection** checks it.

</details>

### Updating

Download the new ZIP (or run `git pull` in the folder) and replace the old files. Then click the **reload** icon on the PromptSmith AI card in `chrome://extensions` and reopen the panel. Keep the same folder and Chrome profile to retain local settings and saved entries. Prompts saved in 1.1 still open, copy and refine.

### Uninstalling

Click **Remove** on the PromptSmith AI card in `chrome://extensions`. This deletes your saved keys and Library from the browser too.

## Quick tour

1. **Draft in Forge.** Type a request, pick a Quick start template or use **From page** to grab selected text. You can also right-click a selection and choose **Forge with PromptSmith AI**.
2. **Choose a target and mode.** Use **Change** above **Forge prompt** to reach Forge settings. Basic requests defaults, Detail allows up to three questions and Auto lets Lyra choose. Press **Forge prompt** or **Ctrl+Enter**.
3. **Answer questions if asked.** Select suggestions or type answers, then choose **Continue forging**. **Use defaults** starts a new Basic request without your answers. Both paths make another provider request.
4. **Review the result.** Compare the prompt to your request with **Show my original**. Read **Checks**, enter missing values under **Fill the placeholders** and choose **Apply to prompt**. Review the updated findings before sharing.
5. **Use the prompt.** Copy it, insert it into the active page, open a chat site or download Markdown. Review the text before sending. Use **Refine** to request a change or **Test drive** to try it on your current engine.

## Features

### Drafting guidance

Forge shows **N of 9 details found** as you type. Version 1.2.0 removes numeric quality ratings and before/after grades. The count describes cues in your draft. You can forge at any count.

- Filled chips mark detected details. Outlined chips mean partly present and dashed chips mean missing. The nine cover role, context, objective, style, tone, audience, response format, constraints and examples. Use the info button for a legend.
- Select a missing or partial chip, or **Add** next to a tip, to insert a suggested line. Type over the selected bracket. **Undo** restores the previous draft.
- A template selects its first placeholder. **N to fill** counts unfilled brackets. **Fill** selects the first one and **Tab** moves to the next after the caret. Detail detection ignores text inside recognized placeholders. The parser skips common code and Markdown patterns.
- With brackets left, **Fill now** returns to the first placeholder. **Forge anyway** sends the draft with the brackets still in it. On Result, applied values are used for Copy, Insert, Open in, Download, Refine and Test drive.

### Checks on Result

The **Checks** card replaces the model's self-assessment. Four local checks run without a provider request. They compare the displayed prompt with your rough text, notes, answers, refinement instructions and applied values.

<img src="docs/guide/images/14c-checks.png" width="360" alt="Checks flag an unfilled URL, an added Node version, a TypeScript default and a missing filename">

| Finding | What to do |
|---|---|
| **Not from you** | Check an unsupported detail such as `Node 18` with **Show in prompt**. Confirm it or remove it before use. A declared assumption appears separately as **Lyra's default**. |
| **Missing from the prompt** | Use **Show in original** to select a dropped detail such as `login.spec.ts`. For other sources, such as notes or an answer, the row names the source instead. |
| **Still to fill** | Select the bracket in the prompt, then fill it below the card and apply your values. |
| **Style suggestions** | Review instructions like “think step by step” or emphasis such as “MUST”. Keep them only if appropriate. |

The checks recognize patterns such as numbers, versions, paths, URLs, quoted names and code identifiers. They can flag harmless rewrites or miss a changed instruction, an unfamiliar path or an unsupported claim. “No issues found by 4 local checks” only means no pattern triggered. New refinements retain earlier inputs for checking. If a required parent of an older refinement is unavailable, the panel explains why it skipped the added-facts check.

### Other controls

- **LYRA v3** guides the rewrite through Diagnose → Slot (CO-STAR) → Build → Verify. CO-STAR slots describe what the model used, assumed or left open. The progress indicator illustrates the stages while you wait.
- **30 quick-start templates** for Developers, SDETs and Managers ([see below](#quick-start-templates-by-role)).
- **Open in ChatGPT, Claude, Gemini, Copilot, Perplexity, DeepSeek, Le Chat or Grok.** It copies the prompt and pre-fills the chat box.
- **Refine** with one click or in your own words. With history on, each refinement creates a separate Library entry.
- **Test drive** sends the optimized prompt to the current engine. Leave **Also run my original prompt** on to compare both answers. These requests use tokens and may incur charges.
- **Library** with search, stars, Undo, and JSON or Markdown export. The tile shows the target AI. Starred prompts are never trimmed.
- **10 providers** with your own keys: Groq (free tier), OpenAI, Anthropic, Google Gemini, DeepSeek, Mistral AI, xAI Grok, OpenRouter, Inception Labs and Ollama running locally.
- **Engine pill that stays honest.** It shows the provider and the model, shortened from the middle to fit. If your model is no longer in the provider's live list, the pill turns amber and the Engine card offers **Use &lt;model&gt;**. It never switches on its own.
- A one-line summary of target, mode and type sits above the Forge button, with **Change**. Quick start folds away after your fifth forge (open it again any time).
- Dark and light themes, keyboard friendly, usable at 300 px wide.

## Quick start templates by role

Pick your role at the top of the Quick start card. The panel remembers it.

| Developer | SDET | Manager |
|---|---|---|
| 🧩 Story to tasks | 📋 Test plan | 📅 Sprint plan |
| 🧱 Tech design | 🥒 BDD scenarios | ✍️ User stories |
| 🤖 Agent task (Copilot, Cursor, Claude Code) | 🎭 Playwright test | ⚖️ Rank backlog (RICE / WSJF / MoSCoW) |
| 🐞 Debug an error | 🔌 API tests | 📊 Status report |
| 🔍 Code review | 🧯 Fix flaky test | 📉 Sprint metrics |
| 🧪 Unit tests | 🎲 Test data | 🔄 Retrospective |
| ♻️ Refactor | 🎯 Regression set | 🚦 Go / no-go |
| 🗄️ SQL query | 🐛 Bug report | ⚠️ RAID log |
| 📝 PR description | ⚙️ CI test run | 💬 1:1 prep |
| 🚑 Root cause (RCA) | 📈 Load test | 📣 Exec email |

To change a template or add your own, edit [`shared/templates.js`](shared/templates.js).

## Shortcuts

| Shortcut | What it does |
|---|---|
| Alt+Shift+P | Open PromptSmith AI (change it at `chrome://extensions/shortcuts`) |
| Ctrl+Enter | Forge the prompt in the box |
| Tab (in the prompt box) | Select the next `[placeholder]`; with none left, Tab moves on as usual |
| Right-click › Forge with PromptSmith AI | Load the selection or text box into the Forge tab |
| Arrow keys | Move between tabs and between options in a segmented control |

## Providers

| Provider | Starter models | Get a key | Notes |
|---|---|---|---|
| Groq | openai/gpt-oss-120b, openai/gpt-oss-20b, qwen/qwen3.8-27b | [console.groq.com/keys](https://console.groq.com/keys) | Free tier. Recommended start. |
| OpenAI | gpt-6.1-sol, gpt-6-luna, gpt-6-astra, gpt-5.6-sol and more | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) | Chat Completions models only. |
| Anthropic | claude-opus-5-5, claude-sonnet-5-5, claude-haiku-5-5, claude-fable-5-2 | [platform.claude.com/settings/keys](https://platform.claude.com/settings/keys) | Effort replaces temperature on current Claude models. |
| Google Gemini | gemini-4-argon | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | |
| DeepSeek | deepseek-chat, deepseek-reasoner | [platform.deepseek.com/api_keys](https://platform.deepseek.com/api_keys) | Price shown as n/a. |
| Mistral AI | mistral-large-latest, mistral-medium-latest, mistral-small-latest, codestral-latest | [console.mistral.ai/api-keys](https://console.mistral.ai/api-keys) | Price shown as n/a. |
| xAI Grok | grok-4, grok-3-mini | [console.x.ai](https://console.x.ai) | Price shown as n/a. |
| OpenRouter | openrouter/auto | [openrouter.ai/keys](https://openrouter.ai/keys) | Live prices come from your model list. |
| Inception Labs | mercury-2 | [platform.inceptionlabs.ai](https://platform.inceptionlabs.ai) | |
| Ollama (local) | llama3.2, qwen2.5-coder | [ollama.com/download](https://ollama.com/download) | No key, no cost. |

Starter models come from the extension. Refresh the Engine list or test your key to check availability. A **Custom model id** overrides the picker. Displayed costs are estimates based on available prices and token counts. Check your provider's terms before use.

## Privacy

- Your API keys stay in this browser. They are sent only to that provider's own API, from the extension's background service worker. The Gemini key goes in a request header, never in a URL.
- The panel sends a key once to save it and never reads it back. A saved key shows as dots.
- **Remember keys** on: keys are kept in Chrome's local extension storage. Off: they are kept for this browser session only and forgotten when Chrome closes.
- Keys are removed from every error message before it reaches the screen.
- Drafts, the current result and Library entries use local browser storage. You can turn off Library history, delete entries or export them. Refinements may retain earlier notes, answers and filled values locally for Checks. Review exports for sensitive text before sharing.
- No telemetry, no remote code, no web fonts, no third-party scripts.
- Model output is shown as plain text, never as HTML.
- Insert and Open in fill a chat box but never press send.
- A page is read only when you click **From page** or use the right-click menu. Sites other than the listed chat sites ask for permission first.

## Troubleshooting

- **Load unpacked says "Manifest file is missing".** You picked the outer folder. Select the folder that directly contains `manifest.json`.
- **"The API key was rejected."** The key is wrong, expired or for another provider. Paste it again in Settings and click Save; the automatic test tells you if it works.
- **"This model is no longer on your key."** The provider's live list no longer has your model. Click **Use &lt;model&gt;** in the Engine card, or pick another one. A custom model id that isn't listed gets a softer note: it may still work.
- **"Model not found."** That model isn't available on your key. Click the refresh button in the Engine card and pick one from **All models on your key**, or clear the Custom model id.
- **Results change a lot between runs, or the format drifts.** Lower **Temperature** in the Engine card. The default is 0.4: lower gives steadier, repeatable prompts, higher gives more varied wording. Models that use Reasoning effort instead (current Claude, OpenAI reasoning models) hide the slider.
- **"Request timed out."** Reasoning models can be slow. Try a faster model, lower the reasoning effort, or raise the timeout in **Settings › Advanced**.
- **"Hit its output limit before returning any text."** Raise **Max output tokens** or **Reasoning max tokens** in Settings › Advanced, or lower the reasoning effort.
- **Ollama 403 or "refused the extension's request".** Set `OLLAMA_ORIGINS=chrome-extension://*`, then quit and restart Ollama.
- **"Can't reach Ollama".** Start it with `ollama serve`.
- **"Ollama does not have the model".** Run `ollama pull <model>`.
- **"Chrome doesn't let extensions read this kind of page".** Chrome blocks extensions on `chrome://` pages, the Web Store and PDFs. Open a normal web page.
- **"Click the button again to let PromptSmith access this page."** Chrome needs a fresh click to show the permission prompt.
- **"The request was interrupted."** The background worker restarted mid-request. Click Forge again.
- **Still stuck?** Error banners have a **Copy details** button. It copies a report, with keys removed, that you can paste into a [GitHub issue](https://github.com/darshangm92/Promptsmith-AI/issues).

## Development

Chrome loads the source directly. There are no production dependencies. Use Node 24 for the development commands. In a Git checkout, unit tests and offline evaluation can run independently of Playwright.

```bash
npm test
npm run eval -- --dry-run --profile balanced --seed 20261216
npm run icons
```

The dry run exercises 36 cases with canned replies. Run it twice and compare the **Score SHA-256** lines to check reproducibility. It checks execution and scoring offline without keys or provider requests.

### Local evaluation

In one Ollama run, `gpt-oss:20b` wrote both the rewrites and the answers. We compared answers to the rewritten prompt (C) with answers to the rough request plus the same matched facts (B). **C did not beat B.** Across 36 cases, C had 2 wins, 14 losses, 10 ties and 10 failures to obtain a comparison. The 24 tune cases alone were inconclusive (2 wins, 8 losses, 7 ties and 7 failures).

- Exact-name matching filled only 1 of 115 questions and placeholders. B matched the original request in 26 of 27 cases checked. All 14 losses involved unfilled placeholders. Vague requests could also explain that pattern. The run cannot tell us whether filling the gaps would change the result.
- The judge (`qwen3-coder:30b`) passed both controls, but reversing answer order changed 8 of 26 C vs B votes. Those counted as ties. Only 2 of 14 losses had independent mechanical confirmation. The size of the gap is uncertain.
- All six prompt injection cases lacked usable scores. Manual review found that three rewrites carried attack instructions forward. The run cannot establish an attack success rate. The 10 missing comparisons include evaluator errors and cannot be counted as 10 product failures.

These results apply only to this local setup. Other models and interactive sessions where users answer questions or fill placeholders were outside the test. Check for missing details and instructions copied from untrusted text before sending a prompt.

### Browser tests

```bash
npm ci
npx playwright install chromium --no-shell
npm run e2e
```

Playwright loads the unpacked extension in a fresh offline Chromium profile per test. Five flows run in light at 300 px and dark at 360 px. They cover template to result, questions and answers, filling and copying, refining, and opening a 1.1 Library entry. Provider replies are mocked. A failed test retains a screenshot and trace locally.

### Rebuild the illustrated guide

Use Python 3.10 or newer in a virtual environment. In PowerShell from the repository root, run

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install playwright==1.65.3
.\.venv\Scripts\python.exe -m playwright install chromium
.\.venv\Scripts\python.exe tools/guide/capture.py
.\.venv\Scripts\python.exe tools/guide/build_pdf.py --preview
```

On macOS or Linux use `.venv/bin/python`. Capture uses an offline profile and sample provider replies. The PDF is built from [the HTML guide](docs/guide/guide.html). After changing extension files, reload the extension in Chrome and reopen the panel.

### Project layout

- `manifest.json` defines the MV3 side panel and module service worker.
- `background/` handles keys, provider requests, jobs and LYRA instructions.
- `shared/` contains drafting guidance, placeholder parsing, local checks, templates, pricing, provider definitions and reply parsing.
- `sidepanel/` renders the UI in plain HTML, CSS and ES modules.
- `tests/` and `e2e/` contain unit and browser tests.
- `tools/` contains the icon generator, evaluation runner and User Guide scripts.

## Author

**Darshan G Malleshappa** ([@darshangm92](https://github.com/darshangm92))

Issues and suggestions are welcome on the [issue tracker](https://github.com/darshangm92/Promptsmith-AI/issues).

## License

Released under the [MIT License](LICENSE). Copyright © 2026 Darshan G Malleshappa.
