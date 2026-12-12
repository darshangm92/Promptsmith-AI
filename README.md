# PromptSmith AI

**Forge precision prompts.** PromptSmith AI is a Chrome side-panel extension that turns a rough idea into a prompt that gets a great answer the first time. It is built for software teams (developers, SDETs and engineering managers) who write prompts for ChatGPT, Claude, Gemini and coding agents (GitHub Copilot, Cursor, Claude Code) every day.

You bring your own API key. **Groq's free tier is enough to start**, and nothing is sent anywhere except the request you make.

<table>
  <tr>
    <td><img src="docs/guide/images/04-forge-top.png" alt="Forge tab with a rough prompt, Prompt health and role templates" width="260"></td>
    <td><img src="docs/guide/images/13-result-top.png" alt="Result tab with a before and after score and the optimized prompt" width="260"></td>
    <td><img src="docs/guide/images/16-library.png" alt="Library tab with saved prompts" width="260"></td>
  </tr>
  <tr>
    <td align="center"><b>Forge</b>: write roughly or pick a template</td>
    <td align="center"><b>Result</b>: before and after, ready to copy</td>
    <td align="center"><b>Library</b>: every prompt you forged</td>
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

**You need:** Google Chrome 116 or newer. Microsoft Edge, Brave and other Chromium browsers work the same way.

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

### 3. Add a free Groq key

1. Create a key at [console.groq.com/keys](https://console.groq.com/keys) (free account).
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

Download the new ZIP (or run `git pull` in the folder) and replace the old files. Then click the **reload** icon on the PromptSmith AI card in `chrome://extensions` and reopen the panel. Your keys, settings and Library are kept.

### Uninstalling

Click **Remove** on the PromptSmith AI card in `chrome://extensions`. This deletes your saved keys and Library from the browser too.

## Quick tour

1. **Forge.** Type a rough prompt, or pick a Quick start template and type over the selected `[bracket]`. Choose the target AI and mode, then press **Forge prompt** or **Ctrl+Enter**. A stepper shows Lyra working through Diagnose, Slot, Build and Verify.
2. **Answer (Detail mode).** If Lyra needs details, click a suggestion chip or type an answer, then **Continue forging**. **Use defaults** skips the questions.
3. **Fill placeholders.** Anything Lyra couldn't know is marked like `[APP URL]` instead of being made up. Type the real values under **Fill the placeholders** and click **Apply to prompt**.
4. **Use it.** **Copy**; **Insert in page** (into the chat box of the current tab); **Open in ▾** (opens ChatGPT, Claude, Gemini and others, and pre-fills the box); or **Download** as Markdown. PromptSmith never presses send for you.
5. **Refine or test.** Click a refinement chip ("Make it shorter", "Add edge cases", …) or type your own change. **Run test drive** compares answers from the optimized prompt and your original.
6. **Library.** Search, star, copy or delete past prompts. Click one to open it again.

**Grab from a page:** use **From page** on the Forge tab, or right-click selected text (or a text box) and pick **Forge with PromptSmith AI**.

## Features

- **One box, one button.** Type roughly, press Forge or Ctrl+Enter.
- **Lyra optimizer.** The optimizer is **Lyra**, which follows the **LYRA v3** method: Diagnose → Slot (CO-STAR) → Build → Verify. Lyra rewrites your prompt and never runs it. The only place a prompt actually runs is the opt-in **Test drive**.
- **Prompt health.** A live 0 to 100 score with CO-STAR chips and the top 3 tips, before and after every forge. It runs locally, with no API call. Click a missing chip, or **Add** next to a tip, to add a ready-made line such as `Tone: [direct / formal / friendly].` and type over the selected bracket (one Undo puts it back).
- **Brackets you can see.** Text in `[brackets]` is highlighted in the prompt box and **Tab** jumps to the next one. Bracket text never counts toward the score, an untouched template says "Template: fill the brackets", and Forge warns you (Fill now or Forge anyway) before sending unfilled brackets to Lyra.
- **30 quick-start templates in three role tabs** for Developers, SDETs and Managers ([see below](#quick-start-templates-by-role)).
- **Basic, Detail or Auto mode.** In Detail mode Lyra can ask up to 3 questions, with one-click suggestion chips.
- **Placeholders, not made-up facts.** Unknowns become highlighted `[PLACEHOLDERS]` that you fill in once. Copy, Insert, Open in, Download, Refine and Test drive all use your values.
- **CO-STAR slots and a verification scorecard** show what Lyra filled, defaulted or left for you.
- **Open in ChatGPT, Claude, Gemini, Copilot, Perplexity, DeepSeek, Le Chat or Grok.** It copies the prompt and pre-fills the chat box.
- **Refine** with one click or in your own words. Each refinement is a new Library entry, so earlier versions stay.
- **Test drive** runs the optimized prompt and your original side by side on your engine.
- **Library** with search, stars, Undo, and JSON or Markdown export. Starred prompts are never trimmed.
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

Starter models are current as of December 2026. The live list (the refresh button in the Engine card, or a successful key test) is the source of truth. You can also type any **Custom model id** in the Engine card.

**Cost:** a typical forge uses about 4,000 input and 1,000 output tokens, which is about $0.001 on Groq's `openai/gpt-oss-120b`.

## Privacy

- Your API keys stay in this browser. They are sent only to that provider's own API, from the extension's background service worker. The Gemini key goes in a request header, never in a URL.
- The panel sends a key once to save it and never reads it back. A saved key shows as dots.
- **Remember keys** on: keys are kept in Chrome's local extension storage. Off: they are kept for this browser session only and forgotten when Chrome closes.
- Keys are removed from every error message before it reaches the screen.
- Your Library lives only in this browser. You can turn it off, delete entries, clear it or export it. Nothing is sent to a model except the request you're making right now.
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

There is no build step and there are no runtime dependencies: the folder you load in Chrome is the source. Node 18+ is only used for the tests and icons.

```bash
npm test         # unit tests: node --test "tests/*.test.mjs"
npm run icons    # regenerate icons/icon16..128.png
```

After changing any file, click reload on the PromptSmith AI card in `chrome://extensions` and reopen the panel.

**Rebuilding the User Guide** (optional; needs Python 3.10+ and Playwright: `pip install playwright` then `playwright install chromium`):

```bash
python tools/guide/capture.py     # loads the extension, mocks the API, saves docs/guide/images/*.png
python tools/guide/build_pdf.py   # renders docs/guide/guide.html to PromptSmith-AI-Guide.pdf
```

The capture script uses sample replies, never a real key, and spends no tokens.

### Project layout

- `manifest.json`: Manifest V3, side panel, module service worker.
- `background/`: service worker, key storage, model catalog, job runner, the Forge and Test drive jobs, the Lyra prompts (`prompts/lyra.js`) and the LLM adapters (`llm/providers/openai.js`, `anthropic.js`, `gemini.js`, `compat.js`).
- `shared/`: constants, provider registry, pricing, the Prompt Health analyzer, the `[bracket]` placeholder parser (`placeholders.js`), templates, and JSON parsing and normalizing. Pure modules, shared by the panel, the worker and the tests.
- `sidepanel/`: the panel UI in plain HTML, CSS and ES modules.
- `tests/`: unit tests (`core.test.mjs` for 1.0, `release-a.test.mjs` for the 1.1 Forge tab changes, sample template values in `fixtures/`).
- `tools/make-icons.mjs`: draws the PNG icons with no dependencies.
- `tools/guide/`: scripts that capture screenshots and build the User Guide.
- `PromptSmith-AI-Guide.pdf`: the User Guide. Its source is in `docs/guide/`.

## Author

**Darshan G Malleshappa** ([@darshangm92](https://github.com/darshangm92))

Issues and suggestions are welcome on the [issue tracker](https://github.com/darshangm92/Promptsmith-AI/issues).

## License

Released under the [MIT License](LICENSE). Copyright © 2026 Darshan G Malleshappa.
