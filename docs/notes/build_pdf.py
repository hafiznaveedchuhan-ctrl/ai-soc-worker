"""Build AI-SOC-NOTES.pdf from AI-SOC-NOTES.md (a small Markdown subset).

Run from the repo root:  uv run --with reportlab python docs/notes/build_pdf.py
Supports: # / ## / ### headings, paragraphs, "- " and "1. " lists, ``` code blocks, | tables |,
**bold** and `code`. Uses DejaVu fonts so symbols (✅ ⚠️ ❌ →) render.
"""

import re
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    ListFlowable,
    ListItem,
    PageBreak,
    Paragraph,
    Preformatted,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

HERE = Path(__file__).resolve().parent
SRC, OUT = HERE / "AI-SOC-NOTES.md", HERE / "AI-SOC-NOTES.pdf"
FONTS = Path("/usr/share/fonts/truetype/dejavu")
pdfmetrics.registerFont(TTFont("DV", FONTS / "DejaVuSans.ttf"))
pdfmetrics.registerFont(TTFont("DVB", FONTS / "DejaVuSans-Bold.ttf"))
pdfmetrics.registerFont(TTFont("DVM", FONTS / "DejaVuSansMono.ttf"))
pdfmetrics.registerFontFamily("DV", normal="DV", bold="DVB", italic="DV", boldItalic="DVB")

TEAL = colors.HexColor("#0f766e")
S = {
    "title": ParagraphStyle("t", fontName="DVB", fontSize=22, leading=27, textColor=TEAL, spaceAfter=6),
    "h2": ParagraphStyle("h2", fontName="DVB", fontSize=15, leading=19, textColor=TEAL,
                         spaceBefore=12, spaceAfter=6),
    "h3": ParagraphStyle("h3", fontName="DVB", fontSize=11.5, leading=15, spaceBefore=8, spaceAfter=4),
    "p": ParagraphStyle("p", fontName="DV", fontSize=9.5, leading=13.5, alignment=TA_LEFT, spaceAfter=4),
    "cell": ParagraphStyle("c", fontName="DV", fontSize=8.3, leading=10.8),
    "cellb": ParagraphStyle("cb", fontName="DVB", fontSize=8.3, leading=10.8, textColor=colors.white),
    "code": ParagraphStyle("code", fontName="DVM", fontSize=7.8, leading=10, backColor=colors.HexColor("#f1f5f9"),
                           borderPadding=5, spaceAfter=6, spaceBefore=2),
}


SYMBOLS = {"✅": "✓", "❌": "✗", "⚠️": "⚠", "\ufe0f": ""}  # DejaVu has ✓ ✗ ⚠ but no colour emoji


def inline(text: str) -> str:
    for k, v in SYMBOLS.items():
        text = text.replace(k, v)
    t = escape(text)
    t = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", t)
    t = re.sub(r"`([^`]+)`", r'<font face="DVM" color="#9f1239">\1</font>', t)
    t = re.sub(r"(?<![\w*])\*([^*]+)\*(?!\w)", r"<i>\1</i>", t)
    return t


def table(rows: list[list[str]], width: float) -> Table:
    head, body = rows[0], rows[1:]
    data = [[Paragraph(inline(c), S["cellb"]) for c in head]]
    data += [[Paragraph(inline(c), S["cell"]) for c in r] for r in body]
    n = len(head)
    t = Table(data, colWidths=[width / n] * n, repeatRows=1)
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), TEAL),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cbd5e1")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f8fafc")]),
        ("LEFTPADDING", (0, 0), (-1, -1), 4), ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ]))
    return t


def build() -> None:
    lines = SRC.read_text(encoding="utf-8").splitlines()
    width = A4[0] - 36 * mm
    story: list = []
    i, bullets, numbered = 0, [], []

    def flush() -> None:
        nonlocal bullets, numbered
        if bullets:
            story.append(ListFlowable([ListItem(Paragraph(inline(b), S["p"]), leftIndent=10) for b in bullets],
                                      bulletType="bullet", start="•", leftIndent=12))
        if numbered:
            story.append(ListFlowable([ListItem(Paragraph(inline(b), S["p"]), leftIndent=20) for b in numbered],
                                      bulletType="1", leftIndent=20, bulletFontSize=8.5))
        bullets, numbered = [], []

    while i < len(lines):
        ln = lines[i]
        if ln.startswith("```"):
            flush()
            j = i + 1
            while j < len(lines) and not lines[j].startswith("```"):
                j += 1
            story.append(Preformatted("\n".join(lines[i + 1:j]), S["code"]))
            i = j + 1
            continue
        if ln.startswith("|"):
            flush()
            rows = []
            while i < len(lines) and lines[i].startswith("|"):
                cells = [c.strip() for c in lines[i].strip().strip("|").split("|")]
                if not all(re.fullmatch(r":?-{3,}:?", c) for c in cells):
                    rows.append(cells)
                i += 1
            story += [table(rows, width), Spacer(1, 6)]
            continue
        if ln.startswith("# "):
            flush(); story.append(Paragraph(inline(ln[2:]), S["title"]))
        elif ln.startswith("## "):
            flush()
            if story and ln[3:].startswith(("6.", "10.", "13.", "16.", "19.")):
                story.append(PageBreak())
            story.append(Paragraph(inline(ln[3:]), S["h2"]))
        elif ln.startswith("### "):
            flush(); story.append(Paragraph(inline(ln[4:]), S["h3"]))
        elif re.match(r"^\s*- ", ln):
            if numbered:
                flush()
            bullets.append(re.sub(r"^\s*- ", "", ln))
        elif re.match(r"^\d+\. ", ln):
            if bullets:
                flush()
            numbered.append(re.sub(r"^\d+\. ", "", ln))
        elif re.match(r"^\s{2,}(- |[a-z]\. )", ln) and (bullets or numbered):
            target = numbered if numbered else bullets
            target[-1] += " · " + ln.strip().lstrip("- ")
        elif ln.strip():
            flush(); story.append(Paragraph(inline(ln), S["p"]))
        else:
            flush()
        i += 1
    flush()

    def footer(canvas, doc) -> None:  # noqa: ANN001
        canvas.setFont("DV", 7.5)
        canvas.setFillColor(colors.grey)
        canvas.drawString(18 * mm, 10 * mm, "AI-SOC Project Notes · Hafiz Naveed Uddin · 2026-11-23")
        canvas.drawRightString(A4[0] - 18 * mm, 10 * mm, f"Page {doc.page}")

    SimpleDocTemplate(str(OUT), pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm,
                      bottomMargin=16 * mm, title="AI-SOC Project Notes", author="Hafiz Naveed Uddin").build(
        story, onFirstPage=footer, onLaterPages=footer)
    print(f"wrote {OUT}")


if __name__ == "__main__":
    build()
