"""Deterministic DXF reader for the analyze flow: layers, lengths, areas, blocks, texts. No model."""
import math
import os
from collections import defaultdict

UNITS = {0: "غير محدد", 1: "بوصة", 2: "قدم", 4: "مم", 5: "سم", 6: "متر", 7: "كم"}
TO_M = {4: 0.001, 5: 0.01, 6: 1.0, 1: 0.0254, 2: 0.3048, 7: 1000.0}


def _poly_len_area(pts, closed):
    n = len(pts)
    ln = sum(math.dist(pts[i][:2], pts[i + 1][:2]) for i in range(n - 1))
    if closed and n > 2:
        ln += math.dist(pts[-1][:2], pts[0][:2])
    ar = 0.0
    if closed and n > 2:
        ar = abs(sum(pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1] for i in range(n))) / 2
    return ln, ar


def read_dxf(path):
    import ezdxf
    doc = ezdxf.readfile(path)
    msp = doc.modelspace()
    u = int(doc.header.get("$INSUNITS", 0) or 0)
    lay = defaultdict(lambda: {"n": 0, "len": 0.0, "area": 0.0, "types": defaultdict(int)})
    blocks = defaultdict(int)
    texts = []
    xs, ys = [], []
    for e in msp:
        t = e.dxftype()
        L = lay[e.dxf.layer]
        L["n"] += 1
        L["types"][t] += 1
        try:
            if t == "LINE":
                a, b = e.dxf.start, e.dxf.end
                L["len"] += math.dist((a.x, a.y), (b.x, b.y)); xs += [a.x, b.x]; ys += [a.y, b.y]
            elif t == "LWPOLYLINE":
                pts = [(p[0], p[1]) for p in e.get_points("xy")]
                l, a = _poly_len_area(pts, e.closed); L["len"] += l; L["area"] += a
                xs += [p[0] for p in pts]; ys += [p[1] for p in pts]
            elif t == "POLYLINE":
                pts = [(v.dxf.location.x, v.dxf.location.y) for v in e.vertices]
                if pts:
                    l, a = _poly_len_area(pts, e.is_closed); L["len"] += l; L["area"] += a
                    xs += [p[0] for p in pts]; ys += [p[1] for p in pts]
            elif t == "CIRCLE":
                r = e.dxf.radius; L["len"] += 2 * math.pi * r; L["area"] += math.pi * r * r
                xs += [e.dxf.center.x - r, e.dxf.center.x + r]; ys += [e.dxf.center.y - r, e.dxf.center.y + r]
            elif t == "ARC":
                r = e.dxf.radius; sweep = (e.dxf.end_angle - e.dxf.start_angle) % 360
                L["len"] += r * math.radians(sweep); xs.append(e.dxf.center.x); ys.append(e.dxf.center.y)
            elif t in ("TEXT", "MTEXT"):
                tx = (e.dxf.text if t == "TEXT" else e.text).replace("\n", " ").strip()
                if tx:
                    texts.append((e.dxf.layer, tx[:80]))
            elif t == "INSERT":
                blocks[e.dxf.name] += 1
                xs.append(e.dxf.insert.x); ys.append(e.dxf.insert.y)
        except Exception:
            continue
    return {"units": u, "layers": lay, "blocks": blocks, "texts": texts,
            "extent": (min(xs), min(ys), max(xs), max(ys)) if xs else None, "total": sum(v["n"] for v in lay.values())}


def dxf_report(path, out_dir):
    """Writes dxf_summary.xlsx into out_dir and returns an Arabic summary text."""
    import openpyxl
    from openpyxl.styles import Font, PatternFill
    d = read_dxf(path)
    f = TO_M.get(d["units"])
    unit = UNITS.get(d["units"], "غير محدد")
    wb = openpyxl.Workbook()
    ws = wb.active; ws.title = "Layers"; ws.sheet_view.rightToLeft = True
    hdr = ["الطبقة", "عدد العناصر", "الأنواع", "الطول (وحدة الرسم)", "الطول (متر)" if f else "الطول (متر، الوحدة مجهولة)", "المساحة المقفولة (م²)" if f else "المساحة المقفولة (وحدة²)"]
    ws.append(hdr)
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor="1F4E78")
    rows = sorted(d["layers"].items(), key=lambda kv: -kv[1]["n"])
    for name, v in rows:
        ws.append([name, v["n"], "، ".join("%s×%d" % (k, c) for k, c in sorted(v["types"].items(), key=lambda kc: -kc[1])[:6]), round(v["len"], 2), round(v["len"] * f, 3) if f else None, round(v["area"] * f * f, 3) if f else round(v["area"], 2)])
    ws.append(["الإجمالي", d["total"], "", round(sum(v["len"] for v in d["layers"].values()), 2), round(sum(v["len"] for v in d["layers"].values()) * f, 3) if f else None, None])
    for col, w in zip("ABCDEF", (28, 12, 40, 20, 18, 22)):
        ws.column_dimensions[col].width = w
    if d["blocks"]:
        w2 = wb.create_sheet("Blocks"); w2.append(["البلوك", "العدد"])
        for k, c in sorted(d["blocks"].items(), key=lambda kc: -kc[1]):
            w2.append([k, c])
    if d["texts"]:
        w3 = wb.create_sheet("Texts"); w3.append(["الطبقة", "النص"])
        for t in d["texts"][:2000]:
            w3.append(list(t))
    wb.save(os.path.join(out_dir, "dxf_summary.xlsx"))
    top = rows[:6]
    lines = ["قريت ملف الـ DXF: %d عنصر في %d طبقة. وحدة الرسم: %s%s." % (d["total"], len(rows), unit, "" if f else " (مش متحددة في الملف، فالأطوال بوحدة الرسم)")]
    if d["extent"]:
        x0, y0, x1, y1 = d["extent"]; lines.append("أبعاد الرسم التقريبية: %.1f × %.1f %s." % (x1 - x0, y1 - y0, "وحدة رسم"))
    for name, v in top:
        s = "• %s: %d عنصر" % (name, v["n"])
        if v["len"]:
            s += "، طول %s" % (("%.2f م" % (v["len"] * f)) if f else ("%.1f وحدة" % v["len"]))
        if v["area"] and f:
            s += "، مساحة مقفولة %.2f م²" % (v["area"] * f * f)
        lines.append(s)
    if d["blocks"]:
        lines.append("بلوكات: " + "، ".join("%s×%d" % kc for kc in sorted(d["blocks"].items(), key=lambda kc: -kc[1])[:6]))
    lines.append("الملف المرفق فيه كل الطبقات والبلوكات والنصوص.")
    return "\n".join(lines)
