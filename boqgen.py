"""Deterministic BOQ (bill of quantities) workbook. No model involved, so formulas are always right."""
import io
import re

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill, Border, Side
from openpyxl.utils import get_column_letter

BOQ_RE = re.compile(r"(BOQ|حصر\s*كميات|مقايسة|بنود\s*الأعمال)", re.I)


def is_boq(text: str) -> bool:
    return bool(BOQ_RE.search(text or ""))


def _waste(text: str) -> float:
    t = (text or "").translate(str.maketrans("٠١٢٣٤٥٦٧٨٩٫", "0123456789."))
    m = re.search(r"(?:هالك|فاقد|waste)[^\d]{0,12}(\d+(?:\.\d+)?)", t) or re.search(r"(\d+(?:\.\d+)?)\s*[%٪]\s*(?:هالك|فاقد)", t)
    if m:
        v = float(m.group(1))
        if 0 <= v <= 50:
            return v / 100
    return 0.05


def build_boq(request: str, sections: int = 3, rows: int = 10) -> bytes:
    w = _waste(request)
    wb = Workbook()
    ws = wb.active
    ws.title = "BOQ"
    ws.sheet_view.rightToLeft = True
    heads = ["البند", "الوصف", "الوحدة", "الكمية", "سعر الوحدة", "الإجمالي", "نسبة الهالك", "الإجمالي بعد الهالك"]
    gold = PatternFill("solid", fgColor="D9B45A")
    grey = PatternFill("solid", fgColor="EFEFEF")
    thin = Side(style="thin", color="999999")
    box = Border(left=thin, right=thin, top=thin, bottom=thin)
    for i, h in enumerate(heads, 1):
        c = ws.cell(row=1, column=i, value=h)
        c.font = Font(bold=True)
        c.fill = gold
        c.alignment = Alignment(horizontal="center")
        c.border = box
    r = 2
    subs = []
    for s in range(1, sections + 1):
        t = ws.cell(row=r, column=1, value="قسم %d: (اكتب اسم القسم)" % s)
        t.font = Font(bold=True)
        for col in range(1, 9):
            ws.cell(row=r, column=col).fill = grey
        r += 1
        first = r
        for n in range(1, rows + 1):
            ws.cell(row=r, column=1, value="%d.%d" % (s, n))
            ws.cell(row=r, column=6, value='=IF(OR(D%d="",E%d=""),"",D%d*E%d)' % (r, r, r, r))
            ws.cell(row=r, column=7, value=w).number_format = "0%"
            ws.cell(row=r, column=8, value='=IF(F%d="","",F%d*(1+G%d))' % (r, r, r))
            for col in range(1, 9):
                ws.cell(row=r, column=col).border = box
            ws.cell(row=r, column=4).number_format = "#,##0.00"
            ws.cell(row=r, column=5).number_format = "#,##0.00"
            ws.cell(row=r, column=6).number_format = "#,##0.00"
            ws.cell(row=r, column=8).number_format = "#,##0.00"
            r += 1
        last = r - 1
        ws.cell(row=r, column=1, value="إجمالي القسم %d" % s).font = Font(bold=True)
        ws.cell(row=r, column=6, value="=SUM(F%d:F%d)" % (first, last)).font = Font(bold=True)
        ws.cell(row=r, column=8, value="=SUM(H%d:H%d)" % (first, last)).font = Font(bold=True)
        for col in (6, 8):
            ws.cell(row=r, column=col).number_format = "#,##0.00"
        subs.append(r)
        r += 2
    ws.cell(row=r, column=1, value="الإجمالي العام").font = Font(bold=True)
    for col in (6, 8):
        L = get_column_letter(col)
        c = ws.cell(row=r, column=col, value="=" + "+".join("%s%d" % (L, x) for x in subs))
        c.font = Font(bold=True)
        c.fill = gold
        c.number_format = "#,##0.00"
    for col, wd in zip("ABCDEFGH", (9, 34, 10, 12, 14, 16, 12, 20)):
        ws.column_dimensions[col].width = wd
    ws.freeze_panes = "A2"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
