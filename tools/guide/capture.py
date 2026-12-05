"""Capture the screenshots used in docs/PromptSmith-AI-Guide.pdf.

Loads the unpacked extension in Playwright's Chromium, mocks the Groq API with the sample
Lyra replies from the build spec (no real key or tokens are used), walks through every
screen and saves PNGs to docs/guide/images/.

Dev-only. Needs Python 3.10+ and Playwright:  pip install playwright && playwright install chromium
Run from the repo root:  python tools/guide/capture.py
"""

import json
import shutil
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "docs" / "guide" / "images"
WIDTH = 400

MODELS = {"object": "list", "data": [
    {"id": "openai/gpt-oss-120b"}, {"id": "openai/gpt-oss-20b"}, {"id": "qwen/qwen3.8-27b"},
    {"id": "llama-3.3-70b-versatile"},
]}

NEEDS_INPUT = {
    "status": "needs_input", "mode": "DETAIL",
    "modeNote": "DETAIL mode: two quick questions will sharpen this. Say BASIC to skip.",
    "targetAI": "ChatGPT", "requestType": "Technical",
    "questions": [
        {"id": "q1", "slot": "Audience", "question": "Who will maintain these tests?",
         "why": "Sets how much explanation goes into the code.", "suggestions": ["Junior QA engineers", "Senior SDETs"]},
        {"id": "q2", "slot": "Response format", "question": "Do you want page objects?",
         "why": "Changes the file structure.", "suggestions": ["Yes, POM", "No, single spec file"]},
    ],
    "optimizedPrompt": "",
}

OPTIMIZED = {
    "status": "optimized", "mode": "DETAIL",
    "modeNote": "DETAIL mode chosen because this is a multi-step test task. Say BASIC to skip questions.",
    "targetAI": "ChatGPT", "requestType": "Technical",
    "assumptions": ["Playwright Test runner with TypeScript"],
    "diagnosis": {"intent": "End-to-end Playwright tests for a login flow", "gaps": ["No app URL", "No test accounts"]},
    "questions": [],
    "optimizedPrompt": (
        "## Role\nYou are a senior SDET who writes maintainable Playwright tests in TypeScript.\n\n"
        "## Context\nWe are testing the login flow of [APP URL]. Test users: [TEST USERNAME] / [TEST PASSWORD].\n\n"
        "## Task\nWrite Playwright Test specs for valid login, invalid password, locked account and empty fields.\n\n"
        "## Constraints\n- Use the page object model (LoginPage class).\n- Use web-first assertions; do not use hard waits.\n\n"
        "## Output format\nOne code block for pages/LoginPage.ts and one for tests/login.spec.ts, then a 3-line run note."
    ),
    "whatChanged": ["Added a senior SDET role", "Listed the four scenarios", "Set page-object and no-hard-wait constraints"],
    "changedSections": [],
    "slots": [
        {"slot": "Context", "status": "placeholder", "value": "Login flow of [APP URL]"},
        {"slot": "Objective", "status": "filled", "value": "Specs for 4 login scenarios"},
        {"slot": "Style", "status": "defaulted", "value": "Technical spec"},
        {"slot": "Tone", "status": "defaulted", "value": "Direct"},
        {"slot": "Audience", "status": "filled", "value": "Junior QA engineers"},
        {"slot": "Response format", "status": "filled", "value": "Two code blocks + run note"},
        {"slot": "Constraints", "status": "filled", "value": "POM, no hard waits"},
        {"slot": "Reasoning", "status": "defaulted", "value": "Not required in output"},
    ],
    "scorecard": [
        {"criterion": "Zero invented facts", "result": "PASS"},
        {"criterion": "Covers all four scenarios", "result": "PASS"},
        {"criterion": "No hard waits", "result": "PASS"},
    ],
    "revisionNote": "", "residualRisk": "",
    "placeholders": ["[APP URL]", "[TEST USERNAME]", "[TEST PASSWORD]"],
    "proTip": "Paste your login page HTML under the prompt so the model picks accurate getByRole locators.",
}

TEST_DRIVE = (
    "## pages/LoginPage.ts\n\n```ts\nexport class LoginPage {\n  constructor(private page: Page) {}\n"
    "  async login(user: string, pw: string) {\n    const p = this.page;\n    await p.getByLabel('Email').fill(user);\n"
    "    await p.getByLabel('Password').fill(pw);\n    await p.getByRole('button',\n      { name: 'Sign in' }).click();\n  }\n}\n```\n\n"
    "**Run note:** `npx playwright test`"
)

SPRINT = dict(
    OPTIMIZED, mode="BASIC", requestType="Complex-agentic",
    modeNote="BASIC mode: smart defaults, no questions.",
    optimizedPrompt=(
        "## Role\nYou are an experienced Scrum master.\n\n## Context\nTeam capacity: [TEAM CAPACITY]. Average velocity: [VELOCITY] points.\n\n"
        "## Task\nPropose a sprint goal, pick the backlog items that fit, list what does not fit and why, and name the top 3 risks.\n\n"
        "## Output format\nA short sprint goal, then a table: item, points, in or out, reason. Then a risks list."
    ),
    placeholders=["[TEAM CAPACITY]", "[VELOCITY]"],
    whatChanged=["Added a Scrum master role", "Asked for a table with reasons", "Added a risks list"],
)

state = {"reply": NEEDS_INPUT, "hold": False, "held": None}


def completion(text, prompt_tokens=4200, completion_tokens=900):
    return {"choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": text}}],
            "usage": {"prompt_tokens": prompt_tokens, "completion_tokens": completion_tokens}}


def handle(route):
    url = route.request.url
    if url.endswith("/models"):
        return route.fulfill(status=200, content_type="application/json", body=json.dumps(MODELS))
    body = route.request.post_data or ""
    if "Lyra" in body:
        if state["hold"]:
            state["held"] = route  # answered later, so the "forging" state can be captured
            return None
        return route.fulfill(status=200, content_type="application/json", body=json.dumps(completion(json.dumps(state["reply"]))))
    return route.fulfill(status=200, content_type="application/json", body=json.dumps(completion(TEST_DRIVE, 300, 420)))


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    profile = Path(tempfile.mkdtemp(prefix="ps-guide-"))
    try:
        with sync_playwright() as p:
            ctx = p.chromium.launch_persistent_context(
                str(profile), channel="chromium", headless=True,
                viewport={"width": WIDTH, "height": 860}, device_scale_factor=2, color_scheme="dark",
                args=[f"--disable-extensions-except={ROOT}", f"--load-extension={ROOT}"],
            )
            ctx.route("https://api.groq.com/**", handle)
            sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
            ext_id = sw.url.split("/")[2]
            page = ctx.new_page()
            errors = []
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(f"chrome-extension://{ext_id}/sidepanel/sidepanel.html")
            page.wait_for_timeout(800)

            def shot(name, full=True, locator=None):
                page.wait_for_timeout(350)
                path = str(OUT / f"{name}.png")
                if locator is not None:
                    # Hide the sticky Forge button so it can't overlap a cropped card.
                    page.add_style_tag(content=".forge-dock.crop-hide{visibility:hidden}")
                    if name != "11-forging":
                        page.evaluate("document.querySelector('.forge-dock').classList.add('crop-hide')")
                    locator.screenshot(path=path)
                    page.evaluate("document.querySelector('.forge-dock').classList.remove('crop-hide')")
                elif full:
                    # Grow the viewport to the page height so sticky bars stay at the top and bottom.
                    page.evaluate("window.scrollTo(0, 0)")
                    height = page.evaluate("document.documentElement.scrollHeight")
                    page.set_viewport_size({"width": WIDTH, "height": height})
                    page.wait_for_timeout(300)
                    page.screenshot(path=path)
                    page.set_viewport_size({"width": WIDTH, "height": 860})
                else:
                    page.evaluate("window.scrollTo(0, 0)")
                    page.wait_for_timeout(200)
                    page.screenshot(path=path)
                print("saved", name)

            def tab(name):
                page.click(f"#tab-{name}")
                page.wait_for_timeout(300)
                page.evaluate("window.scrollTo(0, 0)")

            # 1. First run: no key yet.
            shot("01-first-run", full=False)

            # 2. Settings: save a (fake) Groq key; the auto-test hits the mocked /models.
            tab("settings")
            page.fill("#groqKeyRow input", "demo-key-for-screenshots-only")
            page.locator("#groqKeyRow").get_by_role("button", name="Save").click()
            page.wait_for_timeout(1500)
            shot("02-settings-key", locator=page.locator(".card.featured"))
            page.wait_for_timeout(2500)
            shot("03-settings", full=False)

            # 3. Forge tab with a rough prompt, SDET templates and the Engine card open.
            tab("forge")
            page.click("#roleSeg button[data-value='sdet']")
            page.fill("#rough", "write playwright tests for our login page")
            page.locator("#modeSeg button[data-value='DETAIL']").click()
            page.wait_for_timeout(400)
            shot("04-forge-top", full=False)
            shot("05-health", locator=page.locator(".health-card"))
            shot("06-quickstart-sdet", locator=page.locator("#templateGrid").locator(".."))
            page.click("#roleSeg button[data-value='dev']")
            shot("07-quickstart-dev", locator=page.locator("#templateGrid").locator(".."))
            page.click("#roleSeg button[data-value='manager']")
            shot("08-quickstart-manager", locator=page.locator("#templateGrid").locator(".."))
            page.click("#roleSeg button[data-value='sdet']")
            shot("09-forge-settings", locator=page.locator("#targetSeg").locator("xpath=ancestor::div[contains(@class,'card')][1]"))
            page.evaluate("document.querySelector('#engineCard').open = true")
            page.wait_for_timeout(500)
            shot("10-engine", locator=page.locator("#engineCard"))
            page.evaluate("document.querySelector('#engineCard').open = false")

            # 4. Forging: stepper and busy button (reply delayed).
            state["reply"], state["hold"] = NEEDS_INPUT, True
            page.click("#forgeBtn")
            page.wait_for_timeout(2600)
            shot("11-forging", locator=page.locator(".forge-dock"))
            state["hold"] = False
            held = state["held"]
            held.fulfill(status=200, content_type="application/json", body=json.dumps(completion(json.dumps(NEEDS_INPUT))))
            page.wait_for_selector("text=Continue forging", timeout=20000)

            # 5. Detail questions.
            page.evaluate("window.scrollTo(0, 0)")
            page.wait_for_timeout(2800)  # let the toast fade
            shot("12-questions", full=False)
            page.locator(".suggestion", has_text="Junior QA engineers").click()
            page.locator(".suggestion", has_text="Yes, POM").click()

            # 6. Optimized result.
            state["reply"] = OPTIMIZED
            page.get_by_role("button", name="Continue forging").click()
            page.wait_for_selector("text=Apply to prompt", timeout=20000)
            page.wait_for_timeout(3400)  # let the "Forged!" toast fade
            page.evaluate("window.scrollTo(0, 0)")
            shot("13-result-top", full=False)
            page.fill("#ph-0", "https://demo.example.com/login")
            page.fill("#ph-1", "qa.user@example.com")
            page.fill("#ph-2", "from env TEST_PASSWORD")
            page.get_by_role("button", name="Apply to prompt").click()
            page.wait_for_timeout(5600)  # let the toast fade

            def card(title):
                return page.locator(".card").filter(has=page.locator(".card-title", has_text=title)).first

            shot("14a-placeholders", locator=card("Fill the placeholders"))
            shot("14b-slots", locator=card("CO-STAR slots"))
            shot("14c-scorecard", locator=card("Verification scorecard"))
            shot("14d-refine", locator=card("Refine"))

            # 7. Test drive.
            page.get_by_role("button", name="Run test drive").click()
            page.wait_for_timeout(2500)
            shot("15-test-drive", locator=page.get_by_role("button", name="Run test drive").locator("xpath=ancestor::*[contains(@class,'card')][1]"))

            # 8. A refinement, a star and a second prompt, so the Library has a few entries.
            page.locator(".chip-btn", has_text="Make it shorter").click()
            page.wait_for_timeout(2000)
            tab("forge")
            page.click("#roleSeg button[data-value='manager']")
            page.locator(".template-btn", has_text="Sprint plan").click()
            page.locator("#modeSeg button[data-value='BASIC']").click()
            state["reply"] = SPRINT
            page.click("#forgeBtn")
            # 1.1: the template still has [brackets], so Forge first shows a note (HLT-04).
            page.wait_for_timeout(300)
            if page.locator("#phNote").is_visible():
                page.click("#phForgeAnyway")
            page.wait_for_selector("text=Apply to prompt", timeout=20000)
            page.wait_for_timeout(5600)
            tab("library")
            page.locator(".lib-list button[aria-label*='tar']").last.click()
            page.wait_for_timeout(5600)
            page.set_viewport_size({"width": WIDTH, "height": 560})
            shot("16-library", full=False)
            page.set_viewport_size({"width": WIDTH, "height": 860})

            # 9. Light theme.
            page.click("#themeToggle")
            tab("forge")
            page.wait_for_timeout(400)
            shot("17-light", full=False)

            print("console errors:", errors or "none")
            ctx.close()
    finally:
        shutil.rmtree(profile, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
