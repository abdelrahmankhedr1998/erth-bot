"""Real .xlsx workbooks for the bot, built with openpyxl from a JSON spec the model writes.

Spec shape:
{"filename_hint": "budget", "sheets": [
  {"name": "Data", "freeze": "A2",
   "columns": [{"header": "Item", "width": 24, "format": "@"},
               {"header": "Amount", "width": 14, "format": "#,##0.00"}],
   "rows": [["apples", 10], ...],          # literal rows under the header
   "formulas": {"B10": "=SUM(B2:B9)"},      # extra computed cells
   "named_ranges": [{"name": "Total", "ref": "Data!$B$10"}]}
]}
Formulas stay formulas in the file (Excel recalculates on open). No macros: openpyxl
cannot author vbaProject.bin, so macro requests get an honest refusal instead.
"""

from __future__ import annotations

import io
import json
import logging
import re

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.workbook.defined_name import DefinedName

log = logging.getLogger("aibot.xlsxgen")

HEADER_FILL = PatternFill("solid", fgColor="0F4C5C")
HEADER_FONT = Font(name="Calibri", bold=True, color="FFFFFF", size=11)
BODY_FONT = Font(name="Calibri", size=11)
THIN = Side(style="thin", color="D0D0D0")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)


def _clean_sheet_name(name: str, used: set) -> str:
    name = re.sub(r"[\\/*?\[\]:]", " ", (name or "Sheet").strip())[:31] or "Sheet"
    base, i = name, 2
    while name in used:
        suffix = f" {i}"
        name = base[: 31 - len(suffix)] + suffix
        i += 1
    used.add(name)
    return name


def build_workbook(spec: dict) -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    used: set = set()

    for sheet_spec in spec.get("sheets", []):
        ws = wb.create_sheet(_clean_sheet_name(sheet_spec.get("name"), used))
        columns = sheet_spec.get("columns") or []
        rows = sheet_spec.get("rows") or []
        import re as _re
        _sample = " ".join(str(c.get("header", "")) for c in columns) + " " + " ".join(str(v) for r in rows[:20] for v in (r if isinstance(r, (list, tuple)) else []))
        if _re.search(r"[\u0600-\u06FF]", _sample):
            ws.sheet_view.rightToLeft = True

        for c, col in enumerate(columns, start=1):
            cell = ws.cell(row=1, column=c, value=col.get("header", f"Column {c}"))
            cell.fill = HEADER_FILL
            cell.font = HEADER_FONT
            cell.alignment = Alignment(horizontal="center", vertical="center")
            cell.border = BORDER
            width = col.get("width")
            if isinstance(width, (int, float)) and 6 <= width <= 60:
                ws.column_dimensions[get_column_letter(c)].width = width
            else:
                ws.column_dimensions[get_column_letter(c)].width = 18

        for r, row in enumerate(rows, start=2):
            for c, value in enumerate(row, start=1):
                cell = ws.cell(row=r, column=c, value=value)
                cell.font = BODY_FONT
                cell.border = BORDER
                fmt = (columns[c - 1].get("format") if c - 1 < len(columns) else None)
                if fmt and fmt != "@":
                    cell.number_format = fmt

        for addr, formula in (sheet_spec.get("formulas") or {}).items():
            if not re.fullmatch(r"[A-Za-z]{1,3}\d{1,7}", addr):
                continue
            cell = ws[addr]
            cell.value = formula if str(formula).startswith("=") else f"={formula}"
            cell.font = Font(name="Calibri", size=11, bold=True)

        freeze = sheet_spec.get("freeze")
        if isinstance(freeze, str) and re.fullmatch(r"[A-Za-z]{1,3}\d{1,3}", freeze):
            ws.freeze_panes = freeze.upper()
        elif columns:
            ws.freeze_panes = "A2"

    if not wb.sheetnames:
        raise ValueError("spec produced no sheets")

    named = list(spec.get("named_ranges") or [])
    for sheet_spec in spec.get("sheets", []):
        named.extend(sheet_spec.get("named_ranges") or [])
    for nr in named:
        name = re.sub(r"[^\w.]", "", nr.get("name", ""))
        ref = nr.get("ref", "")
        if name and re.match(r"^[^!]+!\$?[A-Za-z]{1,3}\$?\d{1,7}(:\$?[A-Za-z]{1,3}\$?\d{1,7})?$", ref):
            wb.defined_names[name] = DefinedName(name, attr_text=ref)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


SPEC_INSTRUCTIONS_XLSX = """اكتب وصف ملف Excel بصيغة JSON فقط، من غير أي كلام زيادة ولا ```.
الشكل:
{"filename_hint": "اسم_الملف", "sheets": [
  {"name": "اسم الشيت", "freeze": "A2",
   "columns": [{"header": "عمود", "width": 20, "format": "#,##0.00"}],
   "rows": [["قيمة", 123]],
   "formulas": {"B10": "=SUM(B2:B9)"},
   "named_ranges": [{"name": "Total", "ref": "Data!$B$10"}]}
]}
المطلوب نظام صغير شغال مش مجرد جدول: استخدم معادلات حقيقية (SUM, IF, VLOOKUP أو XLOOKUP، ومراجع بين الشيتات زي =Sheet2!B5)، وخلي الصيغ صحيحة ١٠٠٪ وبتشاور على خلايا موجودة فعلاً. أرقام الصفوف: الصف الأول هو العناوين والبيانات تبدأ من الصف التاني. ممنوع ماكرو أو VBA."""


def parse_spec(raw: str) -> dict:
    text = raw.strip()
    fence = re.search(r"```(?:json)?\s*(.*?)```", text, re.S)
    if fence:
        text = fence.group(1).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end <= start:
        raise ValueError("no JSON object in the model reply")
    spec = json.loads(text[start:end + 1])
    if not isinstance(spec.get("sheets"), list) or not spec["sheets"]:
        raise ValueError("spec has no sheets")
    return spec
