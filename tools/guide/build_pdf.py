"""Build PromptSmith-AI-Guide.pdf (repo root) from docs/guide/guide.html.

Dev-only. See README.md for Python and Playwright setup.
Run from the repo root:  python tools/guide/build_pdf.py
Take fresh screenshots first with tools/guide/capture.py if the UI changed.
Pass --preview to also save a PNG of every page to docs/guide/preview/ (ignored by git).
"""

import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "docs" / "guide" / "guide.html"
PDF = ROOT / "PromptSmith-AI-Guide.pdf"
PREVIEW = ROOT / "docs" / "guide" / "preview"


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 794, "height": 1123}, offline=True)
        page.emulate_media(media="print")
        page.goto(SRC.as_uri())
        page.wait_for_load_state("networkidle")

        problems = page.evaluate("""() => {
            const issues = [];
            for (const img of document.images)
                if (!img.naturalWidth) issues.push(img.getAttribute('src'));
            for (const link of document.links)
                if (link.hash && !document.getElementById(link.hash.slice(1))) issues.push(link.hash);
            document.querySelectorAll('.page').forEach((pg, i) => {
                const body = pg.querySelector('.body, .inner');
                if ([pg, body].some(el => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1))
                    issues.push('overflow on page ' + (i + 1));
            });
            return issues;
        }""")

        if "--preview" in sys.argv:
            PREVIEW.mkdir(parents=True, exist_ok=True)
            for i, pg in enumerate(page.locator(".page").all(), 1):
                pg.screenshot(path=str(PREVIEW / f"page-{i:02}.png"))

        if problems:
            raise ValueError(", ".join(problems))
        page.pdf(path=str(PDF), prefer_css_page_size=True, print_background=True, outline=True, tagged=True)
        browser.close()
    print("wrote", PDF.relative_to(ROOT), f"({PDF.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
