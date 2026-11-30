"""GitHub Actions entry for heavy generation jobs dispatched by the Cloudflare
worker. Usage: python docgen_entry.py --chat-id N --kind pdf|xlsx|docx|stickers|montage
--payload '<text or json>'"""
import argparse
import html
import json
import os
import re
import subprocess
import sys
import tempfile

import bot
import montage


def _fetch_url(u: str) -> bytes:
    import requests
    r = requests.get(u, timeout=90)
    r.raise_for_status()
    return r.content


def build_and_send_montage(chat_id: int, files: list) -> None:
    files = [f for f in files if f and f.get("file_id")][:10]
    if len(files) < 2:
        bot.api.send_message(chat_id, "محتاج صورتين على الأقل عشان أعمل الفيديو.")
        return
    tmp = tempfile.mkdtemp()
    paths = []
    for i, f in enumerate(files):
        data = _fetch_url(f["url"]) if f.get("url") else bot.api.download_file(f["file_id"])
        path = os.path.join(tmp, f"in{i}.jpg")
        with open(path, "wb") as fh:
            fh.write(data)
        paths.append(path)
    out = os.path.join(tmp, "montage.mp4")
    montage.build_montage(paths, out)
    with open(out, "rb") as fh:
        blob = fh.read()
    res = bot.api.send_video(chat_id, "montage.mp4", blob, caption="الفيديو جاهز ✅")
    print(f"DELIVERED_MESSAGE_ID={res.get('message_id')} FILE=montage.mp4", flush=True)


def _chunks(text: str, size: int = 3500) -> list:
    out, rest = [], text
    while len(rest) > size:
        cut = rest.rfind("\n", 0, size)
        if cut < size // 2:
            cut = size
        out.append(rest[:cut])
        rest = rest[cut:]
    out.append(rest)
    return out


REPAIR_SYS = ("You fix programs. The user's %s program failed. Output ONLY the full corrected %s program, no explanation, no code fences. "
              "No input(), no network, no installs. Keep the same goal.")


def run_code(chat_id: int, payload: dict, dry: bool) -> None:
    import sandbox

    code = (payload.get("code") or "").strip()
    lang = payload.get("lang") if payload.get("lang") in sandbox.LANGS else "python"
    label = sandbox.LABEL[lang]
    if not code:
        if not dry:
            bot.api.send_message(chat_id, "الكود فاضي، جرب تاني.")
        return
    try:
        import ai
    except Exception:
        ai = None
    fixes = 0
    msgs = [{"role": "system", "content": REPAIR_SYS % (label, label)},
            {"role": "user", "content": "Task: %s\n\nProgram:\n%s" % ((payload.get("request") or "")[:300], code)}]
    while True:
        rc, out, err, d, files = sandbox.run(lang, code)
        print("CODE_RUN lang=%s rc=%s fixes=%d\n--- stdout ---\n%s\n--- stderr ---\n%s" % (lang, rc, fixes, out[-3000:], err[-3000:]), flush=True)
        if rc == 0 or fixes >= 2 or rc in (-1, 124, 137) or "ثانية واتوقف" in err:
            break
        try:
            fixed = _strip_fences(_llm(payload, msgs + [{"role": "user", "content": "Error output:\n" + (err or out)[-1500:] + "\nReturn the full corrected program only."}], ai))
        except Exception as exc:
            print("repair failed: %s" % exc, flush=True)
            break
        if not fixed or fixed.strip() == code.strip():
            break
        msgs += [{"role": "assistant", "content": code}]
        code = fixed.strip()
        fixes += 1
        sandbox.cleanup(d)
    if dry:
        return
    body = (out or "").strip()
    note = (" (صلحت الكود تلقائياً بعد %d محاولة)" % fixes) if fixes and rc == 0 else ""
    if rc == 0:
        text = "شغلت الكود (%s) ✅%s\nالنتيجة:\n<pre>%s</pre>" % (label, note, html.escape(body[:3000] or "(مفيش output)"))
    elif rc in (-1, 124, 137):
        text = "الكود (%s) فضل شغال أكتر من دقيقة فوقفته. غالباً بيشغّل سيرفر أو بيستنى إدخال أو لفة مالهاش آخر. لو عايز موقع استخدم أداة «موقع»، ولو برنامج حسابي اكتبه ينتهي لوحده." % label
    else:
        text = "الكود (%s) طلع خطأ حتى بعد محاولات الإصلاح:\n<pre>%s</pre>" % (label, html.escape((err or body)[-2500:] or "خطأ غير معروف"))
    for chunk in _chunks(text):
        res = bot.api.send_message(chat_id, chunk)
        try:
            print(f"DELIVERED_MESSAGE_ID={res.get('message_id')} FILE=code_text", flush=True)
        except Exception:
            pass
    for fp in files:
        try:
            with open(fp, "rb") as fh:
                bot.api.send_document(chat_id, os.path.basename(fp), fh.read())
        except Exception as exc:
            print("output file send failed: %s" % exc, flush=True)
    try:
        src = sandbox.LANGS[lang][0]
        res = bot.api.send_document(chat_id, src, code.encode("utf-8"), caption="الكود نفسه 👇", mime="text/plain")
        print(f"DELIVERED_MESSAGE_ID={res.get('message_id')} FILE={src}", flush=True)
    except Exception as exc:
        print("code file send failed: %s" % exc, flush=True)
    sandbox.cleanup(d)


DASH_SYS_EXTRA = (
    " DASHBOARD MODE: build ONE polished dashboard image named dashboard.png in OUT (figure about 16x10 inches, dpi 130, light clean style, "
    "title at the top, a row of 3-4 KPI numbers (totals, averages, top item) as big text boxes, then 3-4 meaningful charts (bar, line over time, pie/donut or top-N). "
    "LAYOUT EXACTLY: fig, axes = plt.subplots(2, 2, figsize=(16, 10), dpi=130); fig.subplots_adjust(top=0.78, bottom=0.08, left=0.07, right=0.97, hspace=0.5, wspace=0.22); title with fig.text(0.5, 0.965, ar(title), ha='center', fontsize=24, weight='bold'); the 4 KPIs with fig.text at y=0.88 (label, fontsize 14) and y=0.83 (value, fontsize 22, color #2a6fb0) at x=0.14,0.38,0.62,0.86 (ha='center'); exactly 4 charts, one per axes, no constrained_layout, no gridspec; rotate long x tick labels 30 degrees; the title must be Arabic only (no English words); use comma separators for big numbers via FuncFormatter only when the axis values exceed 1000, use MaxNLocator(integer=True) for counts; For monthly series group by the string month: df.groupby(df[datecol].dt.strftime('%Y-%m'))[value].sum() and plot with those string labels as categories (never resample + shifted tick labels, month labels must match the data month exactly). NEVER apply a number formatter or MaxNLocator to a date/time axis (use strftime labels like %Y-%m for months); never import or call arabic_reshaper or bidi yourself, pass plain Arabic strings; use pandas freq 'ME' not 'M'. Choose the charts from the real columns, never invent data. Every Arabic string drawn on the figure (titles, labels, tick labels, legends) MUST be wrapped with the "
    "predefined function ar(text) (it shapes and reverses Arabic correctly; the font is already set). Format numbers with thousands separators. "
    "Also save the cleaned table as data.xlsx (ws.sheet_view.rightToLeft = True when headers are Arabic, bold header row, auto column widths). Print the Arabic summary as plain text, never through ar(). Print only a 5-line Arabic summary of the key insights with real numbers."
)

ANALYZE_SYS = (
    "You write one Python 3 script that analyses a user's file. Rules: the input file path is in the variable INPUT "
    "(already defined, do not redefine it). Libraries available: pandas, numpy, matplotlib (use Agg), openpyxl, python-docx, "
    "stdlib. Save every result file into the existing folder OUT (already defined), for example cleaned.xlsx, summary.csv or chart.png. "
    "Print a SHORT summary of the findings in Egyptian Arabic with the key numbers (max 12 lines). Never print raw dumps. "
    "No input(), no network, no installs. Handle Arabic text and missing values. Output ONLY the code, no explanation, no fences."
)


def _pdf_text(path: str, pages: int = 30) -> str:
    """Text of a PDF: embedded text first, Arabic+English OCR when the pages are scans."""
    try:
        r = subprocess.run(["pdftotext", "-layout", "-l", str(pages), path, "-"], capture_output=True, text=True, timeout=60)
        txt = (r.stdout or "").strip()
    except Exception:
        txt = ""
    if len(re.sub(r"\s+", "", txt)) >= 200:
        return txt
    try:
        work = tempfile.mkdtemp()
        subprocess.run(["pdftoppm", "-r", "150", "-l", "8", "-png", path, os.path.join(work, "p")], capture_output=True, timeout=120)
        out = []
        for f in sorted(os.listdir(work)):
            if not f.endswith(".png"):
                continue
            o = subprocess.run(["tesseract", os.path.join(work, f), "-", "-l", "ara+eng", "--psm", "6"], capture_output=True, text=True, timeout=90)
            out.append(o.stdout.strip())
        ocr = "\n\n".join(x for x in out if x)
        return ocr if len(ocr) > len(txt) else txt
    except Exception:
        return txt


def _profile_file(path: str, name: str) -> str:
    ext = os.path.splitext(name)[1].lower()
    try:
        if ext in (".csv", ".tsv", ".txt", ".json", ".md"):
            with open(path, "r", encoding="utf-8", errors="replace") as fh:
                return fh.read(2500)
        if ext in (".xlsx", ".xlsm"):
            import openpyxl

            wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
            parts = []
            for ws in wb.worksheets[:5]:
                rows = []
                for i, row in enumerate(ws.iter_rows(values_only=True)):
                    if i >= 8:
                        break
                    rows.append(" | ".join("" if c is None else str(c)[:30] for c in row[:15]))
                parts.append("sheet %r (%s rows x %s cols)\n%s" % (ws.title, ws.max_row, ws.max_column, "\n".join(rows)))
            return "\n\n".join(parts)
        if ext == ".docx":
            import docx

            return "\n".join(p.text for p in docx.Document(path).paragraphs[:40])[:2500]
        if ext == ".pdf":
            return _pdf_text(path)[:6000]
    except Exception as exc:
        return "(could not preview: %s)" % exc
    return "(binary file, %s bytes)" % os.path.getsize(path)


def _strip_fences(t: str) -> str:
    t = t.strip()
    if t.startswith("```"):
        t = t.split("\n", 1)[1] if "\n" in t else ""
    t = t.rstrip()
    if t.endswith("```"):
        t = t[:-3]
    return t.strip()


def _llm(payload: dict, msgs: list, ai) -> str:
    import requests

    if payload.get("api") and payload.get("tok"):
        try:
            r = requests.post(payload["api"], json={"exp": payload["exp"], "tok": payload["tok"], "messages": msgs},
                              headers={"User-Agent": "Mozilla/5.0"}, timeout=90)
            if r.status_code == 200 and r.json().get("text"):
                return r.json()["text"]
            print("llm api status %s" % r.status_code, flush=True)
        except Exception as exc:
            print("llm api failed: %s" % exc, flush=True)
    return ai._complete(msgs)


def analyze_file(chat_id: int, payload: dict, dry: bool) -> None:
    import ai

    name = payload.get("name") or "input"
    request = (payload.get("request") or "حلل الملف ده").strip()[:600]
    work = tempfile.mkdtemp()
    ext = os.path.splitext(name)[1].lower() or ".bin"
    path = os.path.join(work, "input" + ext)
    out_dir = os.path.join(work, "out")
    os.makedirs(out_dir)
    try:
        with open(path, "wb") as fh:
            fh.write(_fetch_url(payload["url"]) if payload.get("url") else bot.api.download_file(payload["file_id"]))
    except Exception as exc:
        print("download failed: %s" % exc, flush=True)
        if not dry:
            bot.api.send_message(chat_id, "مش قادر أفتح الملف، ابعته تاني.")
        return
    dxf_done = False
    code, out, err, rc = "", "", "", 1
    if ext == ".dxf":
        try:
            import dxfread
            out = dxfread.dxf_report(path, out_dir)
            rc, dxf_done = 0, True
        except Exception as exc:
            print("dxf read failed: %s" % exc, flush=True)
    profile = _profile_file(path, name)
    text_path = ""
    if ext == ".pdf":
        try:
            full = _pdf_text(path)
            if full.strip():
                text_path = os.path.join(work, "input.txt")
                with open(text_path, "w", encoding="utf-8") as fh:
                    fh.write(full)
                profile += "\n\n(Full extracted PDF text, scanned pages OCR'd, is a UTF-8 file at the Python variable TEXT: open(TEXT, encoding='utf-8').read(). Use it instead of opening the PDF.)"
        except Exception as exc:
            print("pdf text failed: %s" % exc, flush=True)
    msgs = [
        {"role": "system", "content": ANALYZE_SYS + (DASH_SYS_EXTRA if payload.get("dash") else "")},
        {"role": "user", "content": "File name: %s\nFile preview:\n%s\n\nUser request (Arabic): %s" % (name, profile, request)},
    ]
    for attempt in range(0 if dxf_done else (5 if payload.get("dash") else 3)):
        try:
            code = _strip_fences(_llm(payload, msgs, ai))
        except Exception as exc:
            print("llm failed: %s" % exc, flush=True)
            break
        script = os.path.join(work, "run.py")
        with open(script, "w", encoding="utf-8") as fh:
            pre = ("INPUT = %r\nOUT = %r\nTEXT = %r\nimport matplotlib\nmatplotlib.use('Agg')\n"
                   "import matplotlib.font_manager as _fm\nmatplotlib.rcParams['font.family'] = 'DejaVu Sans'\n"
                   "import re as _re\nimport matplotlib.text as _mt\n"
                   "def _shape(t):\n    try:\n        if isinstance(t, str) and _re.search('[\\u0600-\\u06FF]', t):\n            return _GD(_RS(t))\n    except Exception:\n        pass\n    return t\n"
                   "import arabic_reshaper as _AR\nfrom bidi.algorithm import get_display as _GD\n_RS = _AR.reshape\n"
                   "import sys as _sys, types as _ty\n_m1 = _ty.ModuleType('arabic_reshaper'); _m1.reshape = lambda t, *a, **k: t; _m1.ArabicReshaper = lambda *a, **k: _ty.SimpleNamespace(reshape=lambda t: t); _sys.modules['arabic_reshaper'] = _m1\n"
                   "_m2 = _ty.ModuleType('bidi'); _m3 = _ty.ModuleType('bidi.algorithm'); _m3.get_display = lambda t, *a, **k: t; _m2.algorithm = _m3; _m2.get_display = _m3.get_display; _m1.__version__ = '3.1.0'; _sys.modules['bidi'] = _m2; _sys.modules['bidi.algorithm'] = _m3\n"
                   "import os as _os\n_FD = _os.path.join(matplotlib.get_data_path(), 'fonts', 'ttf')\n"
                   "def _ff(self, prop, *a, **k):\n    try:\n        w = _fm.FontProperties._from_any(prop).get_weight()\n        b = (w in ('bold', 'semibold', 'heavy', 'extra bold', 'black')) or (isinstance(w, (int, float)) and w >= 600)\n    except Exception:\n        b = False\n    return _os.path.join(_FD, 'DejaVuSans-Bold.ttf' if b else 'DejaVuSans.ttf')\n"
                   "_fm.FontManager.findfont = _ff\n"
                   "_orig = _mt.Text.set_text\n"
                   "def _st(self, s):\n    _orig(self, _shape(s) if isinstance(s, str) else s)\n"
                   "_mt.Text.set_text = _st\n"
                   "import sys as _s2\n_s2.stderr.write('DIAG mpl=' + matplotlib.__version__ + ' hook=' + str(_mt.Text.set_text is _st) + ' shaped=' + str([hex(ord(c)) for c in _shape('\u0644\u0627\u0628')]) + '\\n')\n"
                   "def ar(t):\n    return str(t)\n"
                   % (path, out_dir, text_path))
            fh.write(pre + code + "\n")
        try:
            p = subprocess.run([sys.executable, script], capture_output=True, text=True, timeout=120, cwd=work)
            out, err, rc = p.stdout, p.stderr, p.returncode
        except subprocess.TimeoutExpired:
            out, err, rc = "", "timeout after 120s", -1
        print("ANALYZE attempt=%d rc=%s\n--- stdout ---\n%s\n--- stderr ---\n%s" % (attempt, rc, out[-2000:], err[-2000:]), flush=True)
        if rc == 0 and payload.get("dash") and not os.path.exists(os.path.join(out_dir, "dashboard.png")):
            rc = 1
            err = "The script finished but dashboard.png was NOT saved in OUT. Save the dashboard figure to os.path.join(OUT, 'dashboard.png') with fig.savefig(..., dpi=130)."
        if rc == 0:
            break
        msgs += [{"role": "assistant", "content": code}, {"role": "user", "content": "The script failed with this error, fix it and output the full corrected code only:\n" + err[-1500:]}]
    if dry:
        return
    files = sorted(f for f in os.listdir(out_dir) if os.path.isfile(os.path.join(out_dir, f)))[:5]
    if rc != 0 and not files:
        bot.api.send_message(chat_id, "معرفتش أحلل الملف ده بالشكل المطلوب. جرب توضح المطلوب أكتر، أو ابعت الملف بصيغة تانية (CSV أو Excel).")
        return
    text = (out or "").replace("\\n", "\n").strip()[:3500] or "خلصت التحليل 👇"
    for chunk in _chunks(html.escape(text)):
        res = bot.api.send_message(chat_id, chunk)
        print("DELIVERED_MESSAGE_ID=%s FILE=analysis_text" % res.get("message_id"), flush=True)
    for f in files:
        with open(os.path.join(out_dir, f), "rb") as fh:
            bot.api.send_document(chat_id, f, fh.read())


def dry_run_montage() -> None:
    """Build a montage from synthetic images inside the runner; send nothing."""
    import subprocess

    os.makedirs("dryrun", exist_ok=True)
    colors = ["#0e9f6e", "#2563eb", "#e2703a"]
    paths = []
    for i, c in enumerate(colors):
        p = f"dryrun/img{i}.jpg"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c={c}:s=1200x900", "-frames:v", "1", p], check=True)
        paths.append(p)
    out = "dryrun/montage.mp4"
    montage.build_montage(paths, out)
    info = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration,size", "-show_entries", "stream=width,height,codec_name", "-of", "default=nw=1", out],
        capture_output=True, text=True,
    )
    print("DRY_RUN_VIDEO\n" + info.stdout.strip(), flush=True)


def _job_setup(chat_id):
    """If this run was started from an app conversation, label deliveries and report back when done."""
    raw = os.environ.get("JOB_META") or ""
    if not raw.strip():
        return None
    try:
        meta = json.loads(raw)
    except Exception:
        return None
    meta["items"] = []
    meta["first_text"] = True
    api = bot.api
    _call = api.call
    meta['orig'] = lambda cid, t: _call('sendMessage', chat_id=cid, text=t)

    def call(method, files=None, **params):
        import requests
        label = meta.get("label") or ""
        if method == "sendMessage" and isinstance(params.get("text"), str):
            t = params["text"]
            if t.startswith("جاري تجهيز") or t.startswith("بحلل الملف"):
                return {"message_id": 0}
            meta["items"].append({"k": "text", "x": t[:3500]})
            return {"message_id": 0}
        if method in ("sendDocument", "sendVideo", "sendPhoto", "sendVoice", "sendAudio") and files:
            nm, data, mime = "", b"", ""
            for v in files.values():
                if isinstance(v, tuple):
                    nm = str(v[0]); data = v[1]; mime = v[2] if len(v) > 2 else ""
            kind = {"sendPhoto": "photo", "sendVideo": "video", "sendVoice": "audio", "sendAudio": "audio"}.get(method, "doc")
            if kind == "doc" and nm.lower().endswith((".png", ".jpg", ".jpeg", ".webp")):
                kind = "photo"
            try:
                r = requests.post(meta["api"].replace("/job/done", "/job/file"), data=data,
                                  params={"jid": meta["jid"], "exp": meta["exp"], "tok": meta["tok"], "chat_id": chat_id,
                                          "n": nm or kind, "kind": kind, "mime": mime or ""},
                                  headers={"User-Agent": "Mozilla/5.0", "Content-Type": "application/octet-stream"}, timeout=120)
                if r.status_code == 200 and r.json().get("bid"):
                    meta["items"].append({"k": "file", "n": nm or kind, "kind": kind, "size": len(data), "bid": r.json()["bid"]})
                    return {"message_id": 0}
                print("blob upload status %s" % r.status_code, flush=True)
            except Exception as exc:
                print("blob upload failed: %s" % exc, flush=True)
            # fallback: deliver to the Telegram chat
            if label:
                params["caption"] = ("📂 «%s»\n%s" % (html.escape(label), params.get("caption") or "")).strip()
            return _call(method, files=files, **params)
        return _call(method, files=files, **params)

    api.call = call
    return meta


def _job_finish(meta, chat_id, ok):
    if not meta:
        return
    import requests
    for _ in range(3):
        try:
            r = requests.post(meta["api"], json={"jid": meta["jid"], "exp": meta["exp"], "tok": meta["tok"], "chat_id": chat_id,
                                                 "ok": ok, "items": meta["items"][:12]},
                              headers={"User-Agent": "Mozilla/5.0"}, timeout=30)
            if r.status_code == 200:
                return
        except Exception as exc:
            print("job report failed: %s" % exc, flush=True)
    # fallback: the app could not be told, so put the text results in the Telegram chat
    try:
        for it in meta["items"]:
            if it.get("k") == "text":
                meta["orig"](chat_id, it["x"])
    except Exception as exc:
        print("fallback send failed: %s" % exc, flush=True)


def main() -> None:
    _argv_chat = None
    try:
        i = sys.argv.index("--chat-id")
        _argv_chat = int(sys.argv[i + 1])
    except Exception:
        pass
    meta = _job_setup(_argv_chat)
    try:
        _lm = json.loads(os.environ.get("JOB_META") or "{}").get("llm")
        if _lm and "--kind" in sys.argv and sys.argv[sys.argv.index("--kind") + 1] in ("pdf", "xlsx", "docx"):
            import ai as _ai, requests as _rq
            _orig_complete = _ai._complete

            def _proxy_complete(messages, chat_id=None):
                for _ in range(2):
                    try:
                        r = _rq.post(_lm["api"], json={"exp": _lm["exp"], "tok": _lm["tok"], "messages": messages, "maxTokens": 6000},
                                     headers={"User-Agent": "Mozilla/5.0"}, timeout=110)
                        if r.status_code == 200 and r.json().get("text"):
                            return r.json()["text"]
                        print("llm proxy status %s" % r.status_code, flush=True)
                    except Exception as exc:
                        print("llm proxy failed: %s" % exc, flush=True)
                return _orig_complete(messages, chat_id)

            _ai._complete = _proxy_complete
    except Exception as exc:
        print("proxy setup failed: %s" % exc, flush=True)
    ok = False
    try:
        _main()
        ok = True
    except BaseException:
        if not meta and _argv_chat:
            try:
                bot.api.send_message(_argv_chat, "حصلت مشكلة وأنا بجهّز الطلب ومقدرتش أكمّله. ابعته تاني ولو اتكرر قولي.")
            except Exception:
                pass
        raise
    finally:
        _job_finish(meta, _argv_chat, ok and bool(meta and meta["items"]))


def _main() -> None:
    _orig = bot.api.send_message

    def quiet(chat_id, text, *a, **k):  # the worker already sent the instant ack
        if isinstance(text, str) and text.startswith("جاري تجهيز"):
            return None
        return _orig(chat_id, text, *a, **k)

    bot.api.send_message = quiet

    _plain_send = bot.api.send_message

    def logged_send(chat_id, text, *a, **k):
        res = _plain_send(chat_id, text, *a, **k)
        try:
            print(f"DELIVERED_MESSAGE_ID={res.get('message_id')} FILE=text", flush=True)
        except Exception:
            pass
        return res

    bot.api.send_message = logged_send

    _send_document = bot.api.send_document

    def loud_document(chat_id, filename, data, *a, **k):
        res = _send_document(chat_id, filename, data, *a, **k)
        try:
            print(f"DELIVERED_MESSAGE_ID={res.get('message_id')} FILE={filename}", flush=True)
        except Exception:
            print(f"DELIVERED_RAW={str(res)[:300]}", flush=True)
        return res

    bot.api.send_document = loud_document
    p = argparse.ArgumentParser()
    p.add_argument("--chat-id", type=int, required=True)
    p.add_argument("--kind", required=True, choices=["pdf", "xlsx", "docx", "stickers", "montage", "run", "analyze"])
    p.add_argument("--payload", required=True)
    args = p.parse_args()

    dry = os.environ.get("DRY_RUN") == "1"
    if args.kind == "montage" and dry:
        dry_run_montage()
        return
    if args.kind == "analyze":
        analyze_file(args.chat_id, json.loads(args.payload or "{}"), dry)
        return
    if args.kind == "run":
        run_code(args.chat_id, json.loads(args.payload or "{}"), dry)
        return
    if args.kind == "stickers":
        files = json.loads(args.payload).get("files", [])
        for f in files:
            bot.add_media(args.chat_id, {"file_id": f["file_id"]}, f.get("kind", "static"), f.get("suffix", ".png"))
        bot.build_and_send_pack(args.chat_id)
    elif args.kind == "montage":
        build_and_send_montage(args.chat_id, json.loads(args.payload).get("files", []))
    elif args.kind == "xlsx" and (__import__("boqgen").is_bbs(args.payload) or __import__("boqgen").is_dc(args.payload)):
        import boqgen
        bot.api.send_message(args.chat_id, "جاري تجهيز الملف… ⏳")
        if boqgen.is_bbs(args.payload):
            bot.api.send_document(args.chat_id, "BBS.xlsx", boqgen.build_bbs(args.payload), caption="جدول تفريد الحديد جاهز ✅ املا القطر والعدد والطول والأوزان والإجماليات بالمعادلات (وزن المتر = قطر² ÷ 162).")
        else:
            bot.api.send_document(args.chat_id, "DocumentRegister.xlsx", boqgen.build_dc(args.payload), caption="سجل المستندات جاهز ✅ فيه قوائم منسدلة للحالة والتخصص والنوع، وعمود تأخير بيتحسب تلقائياً من تاريخ الرد المطلوب.")
    elif args.kind == "xlsx" and __import__("boqgen").is_boq(args.payload):
        import boqgen
        bot.api.send_message(args.chat_id, "جاري تجهيز الملف… ⏳")
        bot.api.send_document(args.chat_id, "BOQ.xlsx", boqgen.build_boq(args.payload),
                              caption="جدول حصر الكميات جاهز ✅ املا الكمية والسعر والمعادلات هتحسب لوحدها (الهالك %d%%)." % round(boqgen._waste(args.payload) * 100))
    else:
        bot.handle_document(args.chat_id, args.kind, args.payload)


if __name__ == "__main__":
    main()
