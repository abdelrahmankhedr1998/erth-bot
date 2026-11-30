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


def _num(request: str, pat: str, default: int, lo: int, hi: int) -> int:
    t = (request or "").translate(str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789"))
    m = re.search(pat, t)
    if m:
        v = int(m.group(1))
        if lo <= v <= hi:
            return v
    return default


def build_boq(request: str, sections: int = 0, rows: int = 0) -> bytes:
    sections = sections or _num(request, r"(\d+)\s*(?:أقسام|اقسام|قسم)", 3, 1, 15)
    rows = rows or _num(request, r"(\d+)\s*(?:صفوف|صف|بند|بنود)", 10, 1, 100)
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


BBS_RE = re.compile(r"(BBS|bar\s*bending|جدول\s*(?:تفريد|حديد)|تفريد\s*الحديد|كشف\s*حديد)", re.I)
DC_RE = re.compile(r"(document\s*control|doc\s*control|transmittal|سجل\s*(?:المستندات|مستندات|الوثائق)|دوكيومنت\s*كنترول|تتبع\s*المراجعات)", re.I)


def is_bbs(t): return bool(BBS_RE.search(t or ""))
def is_dc(t): return bool(DC_RE.search(t or ""))


def _style_head(ws, n):
    gold = PatternFill("solid", fgColor="D9B45A")
    thin = Side(style="thin", color="999999")
    for i in range(1, n + 1):
        c = ws.cell(row=1, column=i)
        c.font = Font(bold=True); c.fill = gold; c.alignment = Alignment(horizontal="center", wrap_text=True)
        c.border = Border(left=thin, right=thin, top=thin, bottom=thin)


def build_bbs(request: str) -> bytes:
    rows = _num(request, r"(\d+)\s*(?:صفوف|صف|بند|بنود|عنصر)", 30, 1, 300)
    wb = Workbook(); ws = wb.active; ws.title = "BBS"; ws.sheet_view.rightToLeft = True
    heads = ["Bar Mark", "العنصر", "القطر (مم)", "الشكل", "عدد العناصر", "عدد الأسياخ في العنصر", "إجمالي الأسياخ", "طول السيخ (م)", "إجمالي الطول (م)", "وزن المتر (كجم/م)", "الوزن (كجم)"]
    for i, h in enumerate(heads, 1):
        ws.cell(row=1, column=i, value=h)
    _style_head(ws, len(heads))
    for r in range(2, rows + 2):
        ws.cell(row=r, column=7, value='=IF(OR(E%d="",F%d=""),"",E%d*F%d)' % (r, r, r, r))
        ws.cell(row=r, column=9, value='=IF(OR(G%d="",H%d=""),"",G%d*H%d)' % (r, r, r, r))
        ws.cell(row=r, column=10, value='=IF(C%d="","",C%d^2/162)' % (r, r))
        ws.cell(row=r, column=11, value='=IF(OR(I%d="",J%d=""),"",I%d*J%d)' % (r, r, r, r))
        for c in (8, 9, 10, 11):
            ws.cell(row=r, column=c).number_format = "#,##0.00"
    last = rows + 1
    t = last + 2
    ws.cell(row=t, column=1, value="إجمالي الأوزان حسب القطر").font = Font(bold=True)
    for i, d in enumerate((8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 32)):
        r = t + 1 + i
        ws.cell(row=r, column=3, value=d)
        ws.cell(row=r, column=9, value="=SUMIF(C2:C%d,C%d,I2:I%d)" % (last, r, last)).number_format = "#,##0.00"
        ws.cell(row=r, column=11, value="=SUMIF(C2:C%d,C%d,K2:K%d)" % (last, r, last)).number_format = "#,##0.00"
        ws.cell(row=r, column=12, value="=IF(I%d=\"\",\"\",IF(I%d=0,0,ROUNDUP(I%d/12,0)))" % (r, r, r))
    ws.cell(row=t, column=12, value="عدد أسياخ 12م").font = Font(bold=True)
    g = t + 13
    ws.cell(row=g, column=1, value="الإجمالي (كجم)").font = Font(bold=True)
    ws.cell(row=g, column=11, value="=SUM(K2:K%d)" % last).font = Font(bold=True)
    ws.cell(row=g + 1, column=1, value="الإجمالي (طن)").font = Font(bold=True)
    ws.cell(row=g + 1, column=11, value="=K%d/1000" % g).number_format = "0.000"
    for col, wd in zip("ABCDEFGHIJKL", (10, 22, 11, 14, 12, 14, 12, 12, 14, 14, 14, 14)):
        ws.column_dimensions[col].width = wd
    ws.freeze_panes = "A2"
    buf = io.BytesIO(); wb.save(buf); return buf.getvalue()


def build_dc(request: str) -> bytes:
    rows = _num(request, r"(\d+)\s*(?:صفوف|صف|مستند|وثيقة)", 100, 1, 2000)
    wb = Workbook(); ws = wb.active; ws.title = "Register"; ws.sheet_view.rightToLeft = True
    heads = ["رقم المستند", "العنوان", "التخصص", "النوع", "المراجعة", "الحالة", "تاريخ الإصدار", "رقم الإرسال (Transmittal)", "تاريخ الإرسال", "الجهة المستلمة", "تاريخ الرد المطلوب", "تاريخ الرد الفعلي", "حالة الرد", "متأخر؟", "ملاحظات"]
    for i, h in enumerate(heads, 1):
        ws.cell(row=1, column=i, value=h)
    _style_head(ws, len(heads))
    from openpyxl.worksheet.datavalidation import DataValidation
    lists = wb.create_sheet("Lists")
    for i, (h, vals) in enumerate((("الحالة", ["مسودة", "للمراجعة", "للاعتماد", "معتمد", "معتمد بملاحظات", "مرفوض", "ملغي"]), ("حالة الرد", ["لم يتم الرد", "معتمد", "معتمد بملاحظات", "مرفوض"]), ("التخصص", ["معماري", "إنشائي", "ميكانيكا", "كهرباء", "تشطيبات", "عام"]), ("النوع", ["مخطط", "مواصفات", "تقرير", "خطاب", "طلب اعتماد مواد", "طلب فحص"])), 1):
        lists.cell(row=1, column=i, value=h)
        for j, v in enumerate(vals, 2):
            lists.cell(row=j, column=i, value=v)
    for col, ref in (("F", "A"), ("M", "B"), ("C", "C"), ("D", "D")):
        n = {"A": 7, "B": 4, "C": 6, "D": 6}[ref]
        dv = DataValidation(type="list", formula1="=Lists!$%s$2:$%s$%d" % (ref, ref, n + 1), allow_blank=True)
        ws.add_data_validation(dv); dv.add("%s2:%s%d" % (col, col, rows + 1))
    for r in range(2, rows + 2):
        ws.cell(row=r, column=14, value='=IF(AND(K%d<>"",L%d="",K%d<TODAY()),"متأخر","")' % (r, r, r))
        for c in (7, 9, 11, 12):
            ws.cell(row=r, column=c).number_format = "yyyy-mm-dd"
    for col, wd in zip("ABCDEFGHIJKLMNO", (18, 34, 12, 14, 9, 14, 13, 18, 13, 18, 14, 14, 14, 9, 28)):
        ws.column_dimensions[col].width = wd
    ws.freeze_panes = "A2"; ws.auto_filter.ref = "A1:O%d" % (rows + 1)
    buf = io.BytesIO(); wb.save(buf); return buf.getvalue()
