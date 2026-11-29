"""Professional PDF rendering for the bot: true RTL Arabic and LTR English.

Rendering uses fpdf2 with HarfBuzz shaping, so Arabic letter joining comes from the
font's own GSUB table (Cairo ships no presentation-form glyphs, which is why the
reshaper approach fails with it). Fonts (Cairo for Arabic, Lato for English) are
embedded from ./fonts - the file carries them, no references.

Input is a small JSON spec the chat model produces:
  {"title": str, "lang": "ar"|"en" (optional, auto-detected),
   "blocks": [{"heading": str} | {"paragraph": str} | {"bullets": [str, ...]}]}
"""

from __future__ import annotations

import json
import logging
import os
import re

from fpdf import FPDF
from fpdf.enums import XPos, YPos

log = logging.getLogger("aibot.pdfgen")

FONTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts")
MARGIN_MM = 20
ARABIC_RE = re.compile(r"[؀-ۿ]")

INK = (26, 26, 46)
ACCENT = (15, 76, 92)
GREY = (115, 115, 115)


def is_arabic(text: str) -> bool:
    letters = [c for c in text if c.isalpha()]
    if not letters:
        return False
    arabic = sum(1 for c in letters if ARABIC_RE.match(c))
    return arabic / len(letters) > 0.5


class Doc(FPDF):
    def __init__(self, lang: str):
        super().__init__(orientation="P", unit="mm", format="A4")
        self.lang = lang
        self.base = "Cairo" if lang == "ar" else "Lato"
        self.set_text_shaping(True)
        self.set_margins(MARGIN_MM, MARGIN_MM, MARGIN_MM)
        self.set_auto_page_break(True, margin=MARGIN_MM + 6)
        self.add_font(self.base, "", os.path.join(FONTS_DIR, f"{self.base}-Regular.ttf"))
        self.add_font(self.base, "B", os.path.join(FONTS_DIR, f"{self.base}-Bold.ttf"))
        self.add_page()

    def footer(self):
        self.set_y(-14)
        self.set_text_color(*GREY)
        self.set_font(self.base, "", 9)
        n = self.page_no()
        if self.lang == "ar":
            digits = "٠١٢٣٤٥٦٧٨٩"
            label = "صفحة " + "".join(digits[int(d)] for d in str(n))
        else:
            label = f"Page {n}"
        self.cell(0, 8, label, align="C")


def clean_md(text) -> str:
    t = str(text or "")
    t = re.sub(r"\*\*(.+?)\*\*", r"\1", t)
    t = re.sub(r"__(.+?)__", r"\1", t)
    t = re.sub(r"^#{1,6}\s*", "", t.strip())
    return t.replace("**", "").strip()


def render_pdf(spec: dict) -> bytes:
    text_all = spec.get("title", "") + " " + " ".join(
        b.get("heading") or b.get("paragraph") or " ".join(b.get("bullets", []))
        for b in spec.get("blocks", [])
    )
    lang = spec.get("lang") or ("ar" if is_arabic(text_all) else "en")
    align = "R" if lang == "ar" else "L"

    pdf = Doc(lang)

    title = clean_md(spec.get("title"))
    if title:
        pdf.set_text_color(*INK)
        pdf.set_font(pdf.base, "B", 19)
        pdf.multi_cell(0, 11, title, align=align, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        pdf.ln(4)

    for block in spec.get("blocks", []):
        if block.get("heading"):
            pdf.set_text_color(*ACCENT)
            pdf.set_font(pdf.base, "B", 14)
            pdf.multi_cell(0, 8, clean_md(block["heading"]), align=align, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
            pdf.ln(1)
        elif block.get("paragraph"):
            pdf.set_text_color(*INK)
            pdf.set_font(pdf.base, "", 11.5)
            pdf.multi_cell(0, 7, clean_md(block["paragraph"]), align=align, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
            pdf.ln(2)
        elif block.get("bullets"):
            pdf.set_text_color(*INK)
            pdf.set_font(pdf.base, "", 11.5)
            for item in block["bullets"]:
                marker = "• " if lang == "en" else "• "
                pdf.multi_cell(0, 7, marker + clean_md(item), align=align, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
            pdf.ln(2)

    return bytes(pdf.output())


SPEC_INSTRUCTIONS_AR = """اكتب محتوى ملف PDF بصيغة JSON فقط، من غير أي كلام زيادة ولا ```.
الشكل:
{"title": "عنوان الملف", "lang": "ar أو en", "blocks": [
  {"heading": "عنوان فرعي"},
  {"paragraph": "فقرة نصية كاملة"},
  {"bullets": ["نقطة أولى", "نقطة تانية"]}
]}
خلي المحتوى احترافي ومنظم وكامل. لو الطلب بالعربي اكتب المحتوى عربي، لو بالإنجليزي اكتبه إنجليزي."""


def parse_spec(raw: str) -> dict:
    """Extract the JSON spec from a model reply, tolerating fences and prose around it."""
    text = raw.strip()
    fence = re.search(r"```(?:json)?\s*(.*?)```", text, re.S)
    if fence:
        text = fence.group(1).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end <= start:
        raise ValueError("no JSON object in the model reply")
    spec = json.loads(text[start:end + 1])
    if not isinstance(spec.get("blocks"), list):
        raise ValueError("spec has no blocks")
    return spec


def safe_filename(title: str, ext: str, fallback: str) -> str:
    name = re.sub(r"[^\w؀-ۿ -]", "", (title or "").strip())[:60].strip()
    name = re.sub(r"\s+", " ", name)
    return (name or fallback) + ext
