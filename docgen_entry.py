"""GitHub Actions entry for heavy generation jobs dispatched by the Cloudflare
worker. Usage: python docgen_entry.py --chat-id N --kind pdf|xlsx|docx|stickers|montage
--payload '<text or json>'"""
import argparse
import html
import json
import os
import subprocess
import sys
import tempfile

import bot
import montage


def build_and_send_montage(chat_id: int, files: list) -> None:
    files = [f for f in files if f and f.get("file_id")][:10]
    if len(files) < 2:
        bot.api.send_message(chat_id, "محتاج صورتين على الأقل عشان أعمل الفيديو.")
        return
    tmp = tempfile.mkdtemp()
    paths = []
    for i, f in enumerate(files):
        data = bot.api.download_file(f["file_id"])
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


def run_code(chat_id: int, payload: dict, dry: bool) -> None:
    code = (payload.get("code") or "").strip()
    if not code:
        if not dry:
            bot.api.send_message(chat_id, "الكود فاضي، جرب تاني.")
        return
    d = tempfile.mkdtemp()
    path = os.path.join(d, "code.py")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(code)
    out = err = ""
    rc = 0
    try:
        p = subprocess.run([sys.executable, path], capture_output=True, text=True, timeout=90, cwd=d)
        out, err, rc = p.stdout, p.stderr, p.returncode
    except subprocess.TimeoutExpired:
        err = "الكود خد وقت أكتر من 90 ثانية واتوقف."
        rc = -1
    print("CODE_RUN rc=%s\n--- stdout ---\n%s\n--- stderr ---\n%s" % (rc, out[-3000:], err[-3000:]), flush=True)
    if dry:
        return
    body = (out or "").strip()
    if rc == 0:
        text = "شغلت الكود، النتيجة:\n<pre>" + html.escape(body[:3000] or "(مفيش output)") + "</pre>"
    else:
        text = "الكود طلع خطأ:\n<pre>" + html.escape((err or body)[-3000:] or "خطأ غير معروف") + "</pre>"
    for chunk in _chunks(text):
        res = bot.api.send_message(chat_id, chunk)
        try:
            print(f"DELIVERED_MESSAGE_ID={res.get('message_id')} FILE=code_text", flush=True)
        except Exception:
            pass
    try:
        res = bot.api.send_document(chat_id, "code.py", code.encode("utf-8"), caption="الكود نفسه 👇", mime="text/x-python")
        print(f"DELIVERED_MESSAGE_ID={res.get('message_id')} FILE=code.py", flush=True)
    except Exception as exc:
        print("code file send failed: %s" % exc, flush=True)


ANALYZE_SYS = (
    "You write one Python 3 script that analyses a user's file. Rules: the input file path is in the variable INPUT "
    "(already defined, do not redefine it). Libraries available: pandas, numpy, matplotlib (use Agg), openpyxl, python-docx, "
    "stdlib. Save every result file into the existing folder OUT (already defined), for example cleaned.xlsx, summary.csv or chart.png. "
    "Print a SHORT summary of the findings in Egyptian Arabic with the key numbers (max 12 lines). Never print raw dumps. "
    "No input(), no network, no installs. Handle Arabic text and missing values. Output ONLY the code, no explanation, no fences."
)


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
            r = subprocess.run(["pdftotext", "-l", "3", path, "-"], capture_output=True, text=True, timeout=30)
            return r.stdout[:2500]
    except Exception as exc:
        return "(could not preview: %s)" % exc
    return "(binary file, %s bytes)" % os.path.getsize(path)


def _strip_fences(t: str) -> str:
    t = t.strip()
    if t.startswith("```"):
        t = t.split("\n", 1)[1] if "\n" in t else ""
        if t.rstrip().endswith("```"):
            t = t.rstrip()[:-3]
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
            fh.write(bot.api.download_file(payload["file_id"]))
    except Exception as exc:
        print("download failed: %s" % exc, flush=True)
        if not dry:
            bot.api.send_message(chat_id, "مش قادر أفتح الملف، ابعته تاني.")
        return
    profile = _profile_file(path, name)
    msgs = [
        {"role": "system", "content": ANALYZE_SYS},
        {"role": "user", "content": "File name: %s\nFile preview:\n%s\n\nUser request (Arabic): %s" % (name, profile, request)},
    ]
    code, out, err, rc = "", "", "", 1
    for attempt in range(3):
        try:
            code = _strip_fences(_llm(payload, msgs, ai))
        except Exception as exc:
            print("llm failed: %s" % exc, flush=True)
            break
        script = os.path.join(work, "run.py")
        with open(script, "w", encoding="utf-8") as fh:
            fh.write("INPUT = %r\nOUT = %r\nimport matplotlib\nmatplotlib.use('Agg')\n%s\n" % (path, out_dir, code))
        try:
            p = subprocess.run([sys.executable, script], capture_output=True, text=True, timeout=120, cwd=work)
            out, err, rc = p.stdout, p.stderr, p.returncode
        except subprocess.TimeoutExpired:
            out, err, rc = "", "timeout after 120s", -1
        print("ANALYZE attempt=%d rc=%s\n--- stdout ---\n%s\n--- stderr ---\n%s" % (attempt, rc, out[-2000:], err[-2000:]), flush=True)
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


def main() -> None:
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
    else:
        bot.handle_document(args.chat_id, args.kind, args.payload)


if __name__ == "__main__":
    main()
