"""Bundle the ASME PTC 10 Type 2 simulator into a single offline HTML file.

Usage:
    uv run python simulator/ptc10/build.py
"""

from __future__ import annotations

import base64
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC_DIR = HERE / "src"
FONTS_DIR = HERE / "fonts"
DATA_PATH = HERE / "data" / "sim_data.json"
OUT_HTML = HERE.parent / "ptc10_simulator.html"

FONT_SPECS = [
    ("IBM Plex Sans", 400, "normal", "IBMPlexSans-Regular-Latin1.woff2"),
    ("IBM Plex Sans", 400, "italic", "IBMPlexSans-Italic-Latin1.woff2"),
    ("IBM Plex Sans", 500, "normal", "IBMPlexSans-Medium-Latin1.woff2"),
    ("IBM Plex Sans", 600, "normal", "IBMPlexSans-SemiBold-Latin1.woff2"),
    ("IBM Plex Sans", 700, "normal", "IBMPlexSans-Bold-Latin1.woff2"),
    ("IBM Plex Mono", 400, "normal", "IBMPlexMono-Regular-Latin1.woff2"),
    ("IBM Plex Mono", 500, "normal", "IBMPlexMono-Medium-Latin1.woff2"),
    ("IBM Plex Mono", 600, "normal", "IBMPlexMono-SemiBold-Latin1.woff2"),
]

SCRIPT_ORDER = [
    "engine.js",
    "presets.js",
    "diagram.js",
    "charts.js",
    "ui.js",
]


def build_font_css() -> str:
    """Embed local SIL OFL 1.1 IBM Plex woff2 files as base64 @font-face rules."""
    rules = [
        "/* SIL Open Font License 1.1 — IBM Plex Sans & Mono (embedded offline) */"
    ]
    for family, weight, style, filename in FONT_SPECS:
        fpath = FONTS_DIR / filename
        if not fpath.is_file():
            raise FileNotFoundError(f"Missing font file: {fpath}")
        b64 = base64.b64encode(fpath.read_bytes()).decode("ascii")
        rules.append(
            f"@font-face{{font-family:'{family}';font-style:{style};"
            f"font-weight:{weight};font-display:swap;"
            f"src:url(data:font/woff2;base64,{b64}) format('woff2');}}"
        )
    return "<style>\n" + "\n".join(rules) + "\n</style>"


def build(out_path: Path | None = None) -> Path:
    target_html = Path(out_path) if out_path is not None else OUT_HTML
    if not DATA_PATH.is_file():
        raise FileNotFoundError(
            f"Missing {DATA_PATH}. Run `uv run python simulator/ptc10/export_data.py`."
        )

    template = (SRC_DIR / "index.html").read_text(encoding="utf-8")
    css = (SRC_DIR / "style.css").read_text(encoding="utf-8")
    sim_json = DATA_PATH.read_text(encoding="utf-8").strip()

    js_blocks = []
    for js_name in SCRIPT_ORDER:
        js_code = (SRC_DIR / js_name).read_text(encoding="utf-8")
        # Escape any accidental </script> sequence inside JS strings
        js_safe = js_code.replace("</script>", "<\\/script>")
        js_blocks.append(f"/* === {js_name} === */\n{js_safe}")

    html = template
    html = html.replace("<!-- __INJECT_FONTS__ -->", build_font_css(), 1)
    html = html.replace("<!-- __INJECT_STYLE__ -->", f"<style>\n{css}\n</style>", 1)
    html = html.replace(
        "<!-- __INJECT_DATA__ -->",
        f"<script>\nwindow.SIM_DATA = {sim_json};\n</script>",
        1,
    )
    html = html.replace(
        "<!-- __INJECT_SCRIPTS__ -->",
        "<script>\n" + "\n\n".join(js_blocks) + "\n</script>",
        1,
    )

    # Verify no unreplaced markers remain
    if "__INJECT_" in html:
        raise RuntimeError("Unreplaced __INJECT_ placeholder found in output HTML.")

    # Verify zero external network requests (only SVG XML namespace allowed)
    urls = re.findall(r"https?://[^\s\"'<>]+", html)
    non_svg_urls = [u for u in urls if u != "http://www.w3.org/2000/svg"]
    if non_svg_urls:
        raise RuntimeError(
            f"External URLs found in standalone offline HTML: {non_svg_urls}"
        )

    target_html.parent.mkdir(parents=True, exist_ok=True)
    target_html.write_text(html, encoding="utf-8")
    size_bytes = target_html.stat().st_size
    print(f"Built standalone offline simulator: {target_html} ({size_bytes:,} bytes)")
    return target_html


if __name__ == "__main__":
    build()
