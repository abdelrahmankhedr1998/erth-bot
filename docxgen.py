"""Professional .docx rendering for the bot: true RTL Arabic and LTR English.

Built with python-docx plus raw OOXML touches for what the library does not expose:
  - w:bidi on paragraphs and w:rtl on runs, so Arabic reads right-to-left in Word
  - complex-script font (w:rFonts w:cs) set to Cairo for Arabic text
  - a real PAGE field in the footer

Note: docx font *embedding* (obfuscated .odttf parts) is not done here; the file
names Cairo/Lato and Word falls back gracefully when they are not installed.

Input is the same small JSON spec the PDF renderer takes:
  {"title": str, "lang": "ar"|"en" (optional, auto-detected),
   "blocks": [{"heading": str} | {"paragraph": str} | {"bullets": [str, ...]}]}
"""

from __future__ import annotations

import io
import logging

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

from pdfgen import is_arabic, parse_spec, safe_filename  # shared spec handling

log = logging.getLogger("aibot.docxgen")

INK = RGBColor(0x1A, 0x1A, 0x2E)
ACCENT = RGBColor(0x0F, 0x4C, 0x5C)
GREY = RGBColor(0x73, 0x73, 0x73)

AR_FONT = "Cairo"
EN_FONT = "Lato"

SPEC_INSTRUCTIONS_DOCX = """اكتب محتوى ملف وورد بصيغة JSON فقط، من غير أي كلام زيادة ولا ```.
الشكل:
{"title": "عنوان الملف", "lang": "ar أو en", "blocks": [
  {"heading": "عنوان فرعي"},
  {"paragraph": "فقرة نصية كاملة"},
  {"bullets": ["نقطة أولى", "نقطة تانية"]}
]}
خلي المحتوى احترافي ومنظم وكامل. لو الطلب بالعربي اكتب المحتوى عربي، لو بالإنجليزي اكتبه إنجليزي."""


def _set_rtl_paragraph(para) -> None:
    ppr = para._p.get_or_add_pPr()
    bidi = OxmlElement("w:bidi")
    bidi.set(qn("w:val"), "1")
    ppr.append(bidi)
    para.alignment = WD_ALIGN_PARAGRAPH.RIGHT


def _style_run(run, *, arabic: bool, bold: bool = False, size: float = 12,
               color: RGBColor = INK) -> None:
    font = AR_FONT if arabic else EN_FONT
    run.font.name = font
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = color
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.get_or_add_rFonts()
    rfonts.set(qn("w:cs"), font)  # complex-script font: what Word uses for Arabic
    if arabic:
        rtl = OxmlElement("w:rtl")
        rtl.set(qn("w:val"), "1")
        rpr.append(rtl)


def _add_page_number_footer(doc, lang: str) -> None:
    footer = doc.sections[0].footer
    para = footer.paragraphs[0]
    para.alignment = WD_ALIGN_PARAGRAPH.CENTER
    if lang == "ar":
        run = para.add_run("صفحة ")
        _style_run(run, arabic=True, size=9, color=GREY)
    else:
        run = para.add_run("Page ")
        _style_run(run, arabic=False, size=9, color=GREY)
    field = OxmlElement("w:fldSimple")
    field.set(qn("w:instr"), "PAGE")
    r = OxmlElement("w:r")
    rpr = OxmlElement("w:rPr")
    sz = OxmlElement("w:sz")
    sz.set(qn("w:val"), "18")  # 9pt
    rpr.append(sz)
    r.append(rpr)
    t = OxmlElement("w:t")
    t.text = "1"
    r.append(t)
    field.append(r)
    para._p.append(field)


def render_docx(spec: dict) -> bytes:
    text_all = spec.get("title", "") + " " + " ".join(
        b.get("heading") or b.get("paragraph") or " ".join(b.get("bullets", []))
        for b in spec.get("blocks", [])
    )
    lang = spec.get("lang") or ("ar" if is_arabic(text_all) else "en")
    arabic_doc = lang == "ar"

    doc = Document()
    section = doc.sections[0]
    section.top_margin = section.bottom_margin = Cm(2)
    section.left_margin = section.right_margin = Cm(2.2)

    title = (spec.get("title") or "").strip()
    if title:
        para = doc.add_paragraph()
        if arabic_doc:
            _set_rtl_paragraph(para)
        _style_run(para.add_run(title), arabic=is_arabic(title) or arabic_doc,
                   bold=True, size=19)
        para.paragraph_format.space_after = Pt(10)

    for block in spec.get("blocks", []):
        if block.get("heading"):
            para = doc.add_paragraph()
            if arabic_doc:
                _set_rtl_paragraph(para)
            _style_run(para.add_run(block["heading"]), arabic=arabic_doc,
                       bold=True, size=14, color=ACCENT)
        elif block.get("paragraph"):
            para = doc.add_paragraph()
            text = block["paragraph"]
            if arabic_doc or is_arabic(text):
                _set_rtl_paragraph(para)
            _style_run(para.add_run(text), arabic=is_arabic(text) or arabic_doc,
                       size=12)
        elif block.get("bullets"):
            for item in block["bullets"]:
                para = doc.add_paragraph(style="List Bullet")
                if arabic_doc or is_arabic(item):
                    _set_rtl_paragraph(para)
                _style_run(para.add_run(item), arabic=is_arabic(item) or arabic_doc,
                           size=12)

    _add_page_number_footer(doc, lang)

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()
