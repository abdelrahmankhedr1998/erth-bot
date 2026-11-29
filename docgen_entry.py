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
    p.add_argument("--kind", required=True, choices=["pdf", "xlsx", "docx", "stickers", "montage", "run"])
    p.add_argument("--payload", required=True)
    args = p.parse_args()

    dry = os.environ.get("DRY_RUN") == "1"
    if args.kind == "montage" and dry:
        dry_run_montage()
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
