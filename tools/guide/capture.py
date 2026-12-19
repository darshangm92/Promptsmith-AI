"""Capture the screenshots used in PromptSmith-AI-Guide.pdf.

Loads the unpacked extension in an offline Chromium profile. All provider
responses are fixtures. Only the resulting panel screenshots are saved.

Dev-only. Needs Python 3.10+ and Playwright:  see README.md
Run from the repo root:  python tools/guide/capture.py
"""

import json
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "docs" / "guide" / "images"
WIDTH = 400
ROUGH = "Write Playwright tests in login.spec.ts for valid and locked accounts."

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

# CHK-01: intentionally omit the requested file and add an unconfirmed version.
OPTIMIZED = {
    "status": "optimized", "mode": "DETAIL",
    "modeNote": "Detail mode. The tests use page objects and include notes for junior QA engineers.",
    "targetAI": "ChatGPT", "requestType": "Technical",
    "assumptions": ["Use TypeScript."],
    "diagnosis": {"intent": "Test the login flow", "gaps": ["No app URL"]},
    "optimizedPrompt": (
        "## Task\nWrite Playwright tests for [APP URL] using TypeScript on Node 18.\n\n"
        "## Scenarios\n- A valid account can sign in.\n- A locked account sees an error.\n\n"
        "## Output\nReturn a page object and a test file. Explain how to run them for junior QA engineers."
    ),
    "whatChanged": ["Separated the scenarios", "Requested a page object and run instructions"],
    "slots": [
        {"slot": "Context", "status": "placeholder", "value": "Login at [APP URL]"},
        {"slot": "Objective", "status": "filled", "value": "Test both account states"},
        {"slot": "Style", "status": "defaulted", "value": "Technical"},
        {"slot": "Tone", "status": "defaulted", "value": "Direct"},
        {"slot": "Audience", "status": "filled", "value": "Junior QA engineers"},
        {"slot": "Response format", "status": "filled", "value": "Page object and tests"},
    ],
    "placeholders": ["[APP URL]"],
    "proTip": "Use test accounts in a separate environment.",
}

SPRINT = {
    "status": "optimized", "mode": "BASIC", "requestType": "Complex-agentic",
    "optimizedPrompt": "Plan a sprint for [TEAM CAPACITY]. List what fits, what to defer and any risks.",
    "placeholders": ["[TEAM CAPACITY]"],
}

TEST_DRIVE = (
    "## Login scenarios\n\n"
    "- Sign in with a valid test account and check that the dashboard opens.\n"
    "- Try a locked account and check for the error message.\n\n"
    "**Run the tests** with `npx playwright test`."
)


def completion(text):
    return {"choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": text}}],
            "usage": {"prompt_tokens": 4200, "completion_tokens": 900}}


def main():
    """HLT-05 and CHK-01: exercise real panel controls and the extension worker."""
    OUT.mkdir(parents=True, exist_ok=True)
    errors = []
    replies = [NEEDS_INPUT, OPTIMIZED, TEST_DRIVE, TEST_DRIVE, {
        "status": "optimized", "mode": "DETAIL", "requestType": "Technical",
        "optimizedPrompt": "Test valid and locked accounts in login.spec.ts at https://demo.example.com/login.",
    }, SPRINT]
    held = []

    def handle(route):
        request = route.request
        if request.url == "https://api.groq.com/openai/v1/models" and request.method == "GET":
            return route.fulfill(json=MODELS)
        if request.url != "https://api.groq.com/openai/v1/chat/completions" or request.method != "POST" or not replies:
            errors.append("Unexpected HTTP request")
            return route.abort()
        reply = replies.pop(0)
        if reply is NEEDS_INPUT:
            held.append(route)  # Keep the real busy state visible for the stepper.
            return
        route.fulfill(json=completion(reply if isinstance(reply, str) else json.dumps(reply)))

    with sync_playwright() as p:
        with p.chromium.launch_persistent_context(
            "", channel="chromium", headless=True, offline=True,
            viewport={"width": WIDTH, "height": 860}, device_scale_factor=2, color_scheme="dark",
            args=[f"--disable-extensions-except={ROOT}", f"--load-extension={ROOT}"],
        ) as ctx:
            ctx.route(re.compile(r"^https?://"), handle)
            sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
            page = ctx.new_page()
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(f"chrome-extension://{sw.url.split('/')[2]}/sidepanel/sidepanel.html")
            expect(page.get_by_role("button", name="Unit tests")).to_be_visible()
            expect(page.locator("#version")).to_have_text("v" + json.loads((ROOT / "manifest.json").read_text())["version"])

            def card(title):
                return page.locator(".card").filter(has=page.locator(".card-title", has_text=title))

            def shot(name, target, *, panel=False, footer=False):
                # Fit entire cards between the sticky tabs and dock, without changing the UI.
                expect(target).to_be_visible()
                expect(page.locator("#toasts .toast")).to_have_count(0, timeout=10000)
                page.mouse.move(0, 0)
                page.set_viewport_size({"width": WIDTH, "height": 3200})
                page.evaluate("window.scrollTo(0, 0)")
                path = OUT / f"{name}.png"
                if panel:
                    bottom = target.evaluate("el => Math.ceil(el.getBoundingClientRect().bottom)")
                    dock = page.locator("#forgeDock").evaluate("el => el.offsetHeight")
                    extra = page.locator(".app-footer").evaluate("el => el.offsetHeight + 12") if footer else 0
                    page.set_viewport_size({"width": WIDTH, "height": bottom + dock + extra + 6})
                    page.screenshot(path=path, animations="disabled")
                else:
                    target.screenshot(path=path, animations="disabled")
                page.set_viewport_size({"width": WIDTH, "height": 860})
                print("saved", name)

            def tab(name):
                page.locator(f"#tab-{name}").click()
                expect(page.locator(f"#panel-{name}")).to_be_visible()

            def click(name):
                page.get_by_role("button", name=name, exact=True).click()

            def role(value):
                page.locator(f"#roleSeg button[data-value='{value}']").click()

            details = page.locator(".card").filter(has=page.locator("#detailCount"))
            shot("01-first-run", details, panel=True)
            tab("settings")
            row = page.locator("#groqKeyRow")
            row.locator("input").fill("offline-guide-fixture")
            row.get_by_role("button", name="Save").click()
            expect(row).to_contain_text("Key works.")
            expect(row.locator("input")).to_have_value("•" * 28)
            shot("02-settings-key", page.locator(".card.featured"))
            shot("03-settings", card("Key storage"), panel=True)

            tab("forge")
            role("sdet")
            page.locator("#rough").fill(ROUGH)
            page.locator("#modeSeg button[data-value='DETAIL']").click()
            shot("04-forge-top", details, panel=True)
            for value, name in [("sdet", "06-quickstart-sdet"), ("dev", "07-quickstart-dev"),
                                ("manager", "08-quickstart-manager")]:
                role(value)
                shot(name, page.locator("#quickStartCard"))
            role("sdet")
            shot("09-forge-settings", page.locator("#forgeSettingsCard"))
            engine = page.locator("#engineCard")
            if not engine.evaluate("el => el.open"):
                engine.locator("summary").click()
            shot("10-engine", engine)

            page.locator("#forgeBtn").click()
            expect(page.locator("#stepper [data-step='1'].active")).to_be_visible()
            shot("11-forging", page.locator("#forgeDock"))
            held.pop().fulfill(json=completion(json.dumps(NEEDS_INPUT)))
            shot("12-questions", page.get_by_role("button", name="Continue forging"), panel=True)
            click("Junior QA engineers")
            click("Yes, POM")
            click("Continue forging")
            checks = card("Checks")
            expect(checks).to_contain_text("Not from you")
            expect(checks).to_contain_text("Missing from the prompt")
            expect(checks).to_contain_text("Still to fill")
            shot("13-result-top", card("Optimized prompt"), panel=True)
            shot("14c-checks", checks)
            page.get_by_role("textbox", name="[APP URL]").fill("https://demo.example.com/login")
            shot("14a-placeholders", card("Fill the placeholders"))
            click("Apply to prompt")
            expect(checks).not_to_contain_text("Still to fill")
            shot("14b-slots", card("CO-STAR slots"))
            shot("14d-refine", card("Refine"))
            click("Run test drive")
            expect(page.locator(".td-output")).to_contain_text("Login scenarios")
            shot("15-test-drive", card("Test drive"))

            click("Make it shorter")
            expect(page.get_by_role("region", name="Optimized prompt")).to_contain_text("Test valid and locked")
            tab("forge")
            role("manager")
            click("Sprint plan")
            page.locator("#modeSeg button[data-value='BASIC']").click()
            expect(page.locator("#fillBadge")).to_have_text("2 to fill")
            shot("05-details", details)
            page.locator("#forgeBtn").click()
            click("Forge anyway")
            expect(page.get_by_role("region", name="Optimized prompt")).to_contain_text("Plan a sprint")
            tab("library")
            expect(page.locator(".target-tile")).to_have_count(3)
            page.locator("#libList").get_by_role("button", name="Star", exact=True).last.click()
            expect(page.locator("#libList").get_by_role("button", name="Unstar")).to_be_visible()
            shot("16-library", page.locator(".lib-footer"), panel=True, footer=True)
            page.locator("#themeToggle").click()
            tab("forge")
            expect(page.locator("html")).to_have_attribute("data-theme", "light")
            shot("17-light", details, panel=True)

    if errors or replies or held:
        raise RuntimeError(f"Capture incomplete. Errors {errors}, unused replies {len(replies) + len(held)}")
    print("All mock replies used. No unexpected requests or panel errors.")


if __name__ == "__main__":
    main()
