"""Build docs/PromptSmith-AI-Guide.pdf from docs/guide/guide.html.

Dev-only. Needs Python 3.10+ and Playwright:  pip install playwright && playwright install chromium
Run from the repo root:  python tools/guide/build_pdf.py
Take fresh screenshots first with tools/guide/capture.py if the UI changed.
Pass --preview to also save a PNG of every page to docs/guide/preview/ (ignored by git).
"""

import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "docs" / "guide" / "guide.html"
PDF = ROOT / "docs" / "PromptSmith-AI-Guide.pdf"
PREVIEW = ROOT / "docs" / "guide" / "preview"


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 794, "height": 1123})
        page.goto(SRC.as_uri())
        page.wait_for_load_state("networkidle")

        overflow = page.evaluate("""() => [...document.querySelectorAll('.page')].map((pg, i) => {
            const body = pg.querySelector('.body, .inner');
            return body && body.scrollHeight > body.clientHeight + 1 ? i + 1 : 0;
        }).filter(Boolean)""")
        if overflow:
            print("WARNING: content overflows on page(s)", overflow)

        if "--preview" in sys.argv:
            PREVIEW.mkdir(parents=True, exist_ok=True)
            for i, pg in enumerate(page.locator(".page").all(), 1):
                pg.screenshot(path=str(PREVIEW / f"page-{i:02}.png"))

        page.pdf(path=str(PDF), prefer_css_page_size=True, print_background=True)
        browser.close()
    print("wrote", PDF.relative_to(ROOT), f"({PDF.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
