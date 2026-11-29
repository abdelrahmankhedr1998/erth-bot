"""Personal AI assistant + WhatsApp sticker bot on Telegram.

AI features (phase 1)
  any text            ->  chat in Egyptian colloquial Arabic (or fusha with /mode فصحى)
  /imagine <prompt>   ->  generated image from the prompt (also Arabic triggers like «ارسم»)
  photo + caption     ->  answers the caption about the photo (image understanding)

Sticker features (original)
  photos / videos     ->  converted to WhatsApp-spec WebP stickers
  /done               ->  packed into a .wastickers file and sent back
  /tg                 ->  same stickers also published as a Telegram sticker set

Runs with long polling (`python bot.py --poll`) under GitHub Actions; state survives
restarts through the `state` branch (see state.py). A webhook mode is kept for any
future always-on host.

Later phases (not built): voice notes in/out (see ai.py notes), live calls,
bot-built websites published to GitHub Pages. The routing below already separates
per-chat state so multiple users can share the bot.
"""

from __future__ import annotations

import hashlib
import logging
import os
import re
import signal
import threading
import time

from flask import Flask, jsonify, request

import ai
import links
import voice
import websearch
import docxgen
import pdfgen
import state
import xlsxgen
from stickers import (
    MAX_STICKERS,
    MIN_STICKERS,
    StickerError,
    build_wastickers,
    clean_title,
    convert_animated,
    convert_static,
)
from tg import TelegramAPI, TelegramError

def _load_dotenv(path: str = ".env") -> None:
    """Tiny .env reader so a local run needs no extra tooling."""
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv()

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("aibot")

BOT_TOKEN = (os.environ.get("BOT_TOKEN") or "").strip()
PACK_AUTHOR = (os.environ.get("PACK_AUTHOR") or "Sticker Bot").strip()
PUBLIC_URL = (os.environ.get("WEBHOOK_BASE_URL") or os.environ.get("RENDER_EXTERNAL_URL") or "").strip().rstrip("/")
SECRET = (os.environ.get("WEBHOOK_SECRET") or hashlib.sha256(BOT_TOKEN.encode()).hexdigest()[:24]).strip()
STICKER_APP_URL = "https://play.google.com/store/apps/details?id=com.marsvard.stickermakerforwhatsapp"

# Access control: empty = open to everyone, otherwise a comma-separated allow-list.
ALLOWED_CHAT_IDS = {
    int(x) for x in (os.environ.get("ALLOWED_CHAT_IDS") or "").split(",") if x.strip().lstrip("-").isdigit()
}

api = TelegramAPI(BOT_TOKEN) if BOT_TOKEN else None
app = Flask(__name__)

# --------------------------------------------------------------------------- copy

WELCOME = "أنا إيرث، صاحبك ومساعدك 👋 اكتبلي أي حاجة، أو اختار قسم:"

UNKNOWN_TEXT = "مش فاهم الأمر ده، ابعت /menu"

NO_TOKEN = "البوت مش متظبط: التوكن ناقص على السيرفر."

DENIED_TEXT = "البوت ده خاص، مش متاح للاستخدام العام دلوقتي."

QUOTA_TEXT = "الحصة المجانية خلصت مؤقتًا 😅 جرب تاني بعد شوية (بترجع كل يوم)."

MACRO_TEXT = (
    "تنبيه سريع: الماكرو (VBA) مش بيتكتب في الملفات اللي بعملها — لو محتاج ماكرو، الحل الصح "
    "هو ملف قالب .xlsm فيه الماكرو جاهز وأنا أملاه. هعملك الملف من غير ماكرو دلوقتي."
)

ERROR_TEXT = "حصل خطأ غير متوقع، جرب تاني."

# --------------------------------------------------------------------------- menu

MENU_TEXT = "اختار قسم:"

SECTION_PROMPTS = {
    "chat": "اتفضل، احكيلي أو اسألني أي حاجة",
    "search": "اكتب اللي عايز تدور عليه",
    "image": "اكتب وصف الصورة اللي عايزها",
    "pdf": "اكتب موضوع ملف الـ PDF",
    "xlsx": "اكتب المطلوب في ملف الإكسل",
    "docx": "اكتب موضوع ملف الوورد",
    "stickers": "ابعت الصور أو الفيديوهات، ولما تخلص ابعت /done",
}

SOON_TEXT = "لسه شغالين عليها، جاية قريب."

AGAIN_TEXT = "عايز حاجة تانية؟"


def menu_keyboard() -> dict:
    rows = [
        [{"text": "كلام", "callback_data": "m:chat"}],
        [{"text": "صورة من وصف", "callback_data": "m:image"}],
        [{"text": "ملف PDF", "callback_data": "m:pdf"}],
        [{"text": "ملف إكسل", "callback_data": "m:xlsx"}],
        [{"text": "ملف وورد", "callback_data": "m:docx"}],
        [{"text": "ستيكرات", "callback_data": "m:stickers"}],
        [{"text": "قريبًا: فيديو، كودينج، مونتاج", "callback_data": "m:soon"}],
    ]
    if links.google_ready():
        rows.insert(6, [{"text": "الروابط", "callback_data": "m:links"}])
    if websearch.search_ready():
        rows.insert(6, [{"text": "بحث في النت", "callback_data": "m:search"}])
    return {"inline_keyboard": rows}


def again_keyboard(section: str) -> dict:
    return {"inline_keyboard": [[
        {"text": "حاجة تانية", "callback_data": f"m:{section}"},
        {"text": "القائمة", "callback_data": "m:menu"},
    ]]}


def send_menu(chat_id: int) -> None:
    ai.set_section(chat_id, None)
    api.send_message(chat_id, MENU_TEXT, reply_markup=menu_keyboard())


def send_links(chat_id: int) -> None:
    st = links.status(chat_id)
    if st:
        email = st.get("email") or ""
        text = "جوجل: متصل ✅" + (f" ({email})" if email else "")
        kb = {"inline_keyboard": [
            [{"text": "آخر ملفاتي على Drive", "callback_data": "m:link_drive"}],
            [{"text": "فك الربط", "callback_data": "m:link_disconnect"}],
            [{"text": "القائمة", "callback_data": "m:menu"}],
        ]}
        api.send_message(chat_id, text, reply_markup=kb)
        return
    ai.set_section(chat_id, "links")
    kb = {"inline_keyboard": [
        [{"text": "ربط جوجل", "url": links.auth_url(chat_id)}],
        [{"text": "القائمة", "callback_data": "m:menu"}],
    ]}
    api.send_message(
        chat_id,
        "هنربط جوجل (Drive، شيتس، Gmail).\n"
        "١) دوس «ربط جوجل» ووافق على الصلاحيات\n"
        "٢) هتتحول لصفحة فيها كود — انسخه\n"
        "٣) ابعتهولي هنا",
        reply_markup=kb,
    )


def handle_search(chat_id: int, query: str, from_menu: bool = False) -> None:
    if not query:
        api.send_message(chat_id, "اكتب اللي عايز تدور عليه، مثال:\n/search أسعار الذهب النهاردة")
        return
    typing(chat_id)
    try:
        results, grounding = websearch.gather(query)
    except Exception:
        log.warning("search failed for chat %s", chat_id)
        api.send_message(chat_id, "البحث مش شغال دلوقتي، جرب بعد شوية.")
        return
    if not results:
        api.send_message(chat_id, "مفيش نتايج للبحث ده. جرب صياغة تانية.")
        return
    prompt = websearch.ANSWER_PROMPT.replace("{query}", query).replace("{grounding}", grounding[:12000])
    try:
        answer = ai._complete([{"role": "user", "content": prompt}], chat_id)
    except Exception:
        answer = "لقيت ده:\n" + "\n".join(f"• {r.get('title','')}" for r in results[:3])
    sources = "\n\nالمصادر:\n" + "\n".join(f"• {r.get('title','')[:60]}\n{r.get('url','')}" for r in results[:3])
    send_long(chat_id, answer.strip() + sources)
    if from_menu:
        api.send_message(chat_id, AGAIN_TEXT, reply_markup=again_keyboard("search"))


def handle_callback(cb: dict) -> None:
    cb_id = cb.get("id")
    msg = cb.get("message") or {}
    chat_id = (msg.get("chat") or {}).get("id") or (cb.get("from") or {}).get("id")
    data = cb.get("data") or ""
    if not cb_id:
        return
    if chat_id is None or not is_allowed(chat_id) or not data.startswith("m:"):
        try:
            api.answer_callback_query(cb_id)
        except Exception:
            pass
        return
    action = data[2:]
    if action == "soon":
        api.answer_callback_query(cb_id, text=SOON_TEXT, show_alert=True)
        return
    if action == "menu":
        api.answer_callback_query(cb_id)
        send_menu(chat_id)
        return
    if action == "links":
        api.answer_callback_query(cb_id)
        send_links(chat_id)
        return
    if action == "link_disconnect":
        api.answer_callback_query(cb_id)
        links.disconnect(chat_id)
        api.send_message(chat_id, "اتفك الربط. لو عايز تربط تاني، من القائمة ← الروابط.")
        return
    if action == "link_drive":
        api.answer_callback_query(cb_id)
        try:
            names = links.recent_drive_files(chat_id)
        except Exception:
            log.warning("drive listing failed for chat %s", chat_id)
            api.send_message(chat_id, "مش قادر أوصل Drive دلوقتي. لو الربط قديم، فكّه واربط من الأول.")
            return
        if names:
            api.send_message(chat_id, "آخر ملفاتك على Drive:\n" + "\n".join(f"• {n}" for n in names))
        else:
            api.send_message(chat_id, "مفيش ملفات على Drive لسه.")
        return
    if action in SECTION_PROMPTS:
        api.answer_callback_query(cb_id)
        ai.set_section(chat_id, action)
        api.send_message(chat_id, SECTION_PROMPTS[action])
        return
    api.answer_callback_query(cb_id)

# Image-generation triggers: an explicit command, or a message that starts with one
# of these phrases (the rest of the message is the prompt).
IMAGE_TRIGGERS = [
    "ارسم لي", "ارسملي", "ارسم", "اعملي صورة", "اعمل صورة", "عمل صورة",
    "هات صورة", "عايز صورة", "عاوز صورة", "صمم صورة", "صمم", "تخيل ",
    "تخيل", "صورة ل", "draw ", "generate an image", "make an image",
]

# Document triggers: (kind, phrases). The rest of the message is the request.
DOC_TRIGGERS = {
    "pdf": [
        "اعملي ملف pdf", "اعمل ملف pdf", "عايز ملف pdf", "عاوز ملف pdf",
        "اعملي pdf", "اعمل pdf", "عايز pdf", "عاوز pdf", "اكتبلي pdf",
        "ملف pdf", "make a pdf", "create a pdf",
    ],
    "xlsx": [
        "اعملي ملف اكسل", "اعمل ملف اكسل", "عايز ملف اكسل", "عاوز ملف اكسل",
        "اعملي اكسل", "اعمل اكسل", "عايز اكسل", "عاوز اكسل",
        "اعملي ملف excel", "ملف اكسل", "ملف excel", "make an excel", "create an excel",
    ],
    "docx": [
        "اعملي ملف وورد", "اعمل ملف وورد", "عايز ملف وورد", "عاوز ملف وورد",
        "اعملي وورد", "اعمل وورد", "عايز وورد", "عاوز وورد",
        "اعملي ملف word", "ملف وورد", "ملف word", "make a word doc", "create a word doc",
    ],
}
MACRO_RE = re.compile(r"ماكرو|vba|macro", re.I)

SEARCH_TRIGGERS = [
    "ابحثلي عن", "ابحث لي عن", "ابحث عن", "ابحثلي", "ابحث",
    "دورلي على", "دور لي على", "دور على", "دوّر على", "دورلي", "دوّرلي",
    "search for", "search",
]


def extract_search_request(text: str) -> str | None:
    low = text.strip().lower()
    for trig in SEARCH_TRIGGERS:
        if low.startswith(trig.lower()):
            rest = text.strip()[len(trig):].strip(" .،:")
            return rest or None
    return None


def extract_doc_request(text: str) -> tuple[str, str] | None:
    low = " ".join(text.strip().lower().split())
    for kind, phrases in DOC_TRIGGERS.items():
        for phrase in phrases:
            if low.startswith(phrase):
                return kind, text.strip()[len(phrase):].strip(" :،.-")
    return None


def extract_image_prompt(text: str) -> str | None:
    low = text.strip().lower()
    for trigger in IMAGE_TRIGGERS:
        if low.startswith(trigger):
            prompt = text.strip()[len(trigger):].strip(" :،.-")
            return prompt or None
    return None


def is_allowed(chat_id: int) -> bool:
    return not ALLOWED_CHAT_IDS or chat_id in ALLOWED_CHAT_IDS


def send_long(chat_id: int, text: str) -> None:
    """Telegram caps messages at 4096 chars; split on paragraph boundaries."""
    chunks, current = [], ""
    for para in text.split("\n"):
        if len(current) + len(para) + 1 > 4000:
            if current:
                chunks.append(current)
            current = para
        else:
            current = f"{current}\n{para}" if current else para
    if current:
        chunks.append(current)
    for chunk in chunks or [text[:4000]]:
        api.send_message(chat_id, chunk)


def typing(chat_id: int, action: str = "typing") -> None:
    try:
        api.call("sendChatAction", chat_id=chat_id, action=action)
    except Exception:
        pass


# --------------------------------------------------------------------------- sticker sessions


MAX_SESSIONS = 200  # keeps the free instance's memory bounded on a public bot


class Session:
    def __init__(self) -> None:
        self.stickers: list[bytes] = []
        self.kind: str | None = None  # "static" or "animated"
        self.title: str = "ستيكرات"
        self.timer: threading.Timer | None = None
        self.last_used: float = time.time()


SESSIONS: dict[int, Session] = {}
SESSIONS_LOCK = threading.Lock()


def session_for(chat_id: int) -> Session:
    with SESSIONS_LOCK:
        if chat_id not in SESSIONS:
            if len(SESSIONS) >= MAX_SESSIONS:  # evict the least recently used chat
                oldest = min(SESSIONS, key=lambda cid: SESSIONS[cid].last_used)
                SESSIONS.pop(oldest, None)
            SESSIONS[chat_id] = Session()
        SESSIONS[chat_id].last_used = time.time()
        return SESSIONS[chat_id]


def schedule_count_message(chat_id: int, sess: Session) -> None:
    """One short confirmation per batch instead of one per photo."""
    if sess.timer:
        sess.timer.cancel()

    def fire() -> None:
        try:
            n = len(sess.stickers)
            if n == 0:
                return
            if n < MIN_STICKERS:
                left = MIN_STICKERS - n
                text = f"استلمت {n} ✅ — محتاج {left} كمان على الأقل، أو /done لما تخلص."
            else:
                text = f"استلمت {n} ✅ — ابعت كمان، أو /done وأنا أجهز الباكدج."
            api.send_message(chat_id, text)
        except Exception:  # pragma: no cover - network hiccup
            log.exception("count message failed")

    sess.timer = threading.Timer(2.0, fire)
    sess.timer.daemon = True
    sess.timer.start()


# --------------------------------------------------------------------------- sticker helpers


def add_media(chat_id: int, media: dict, kind: str, suffix: str = ".mp4") -> None:
    sess = session_for(chat_id)
    if len(sess.stickers) >= MAX_STICKERS:
        api.send_message(chat_id, f"الباكدج بياخد {MAX_STICKERS} ستيكر بالكتير. ابعت /done وأجهزه، وبعدها /clear لباكدج جديد.")
        return
    try:
        if kind == "animated":
            blob = convert_animated(api.download_file(media["file_id"]), suffix=suffix)
        else:
            blob = convert_static(api.download_file(media["file_id"]))
    except StickerError as exc:
        api.send_message(chat_id, f"الملف ده مش عارف أحوله: {exc}")
        return
    except TelegramError as exc:
        api.send_message(chat_id, f"مشكلة في تنزيل الملف من تليجرام: {exc}")
        return

    if sess.kind and sess.kind != kind:
        api.send_message(
            chat_id,
            "الباكدج الواحد يا إما ستيكرات ثابتة يا إما متحركة، مش الاتنين مع بعض. "
            "ابعت /done للأول وبعدها /clear وابدأ بالنوع التاني.",
        )
        return

    sess.kind = kind
    sess.stickers.append(blob)
    schedule_count_message(chat_id, sess)


def build_and_send_pack(chat_id: int) -> None:
    sess = session_for(chat_id)
    n = len(sess.stickers)
    if n == 0:
        api.send_message(chat_id, "مفيش ستيكرات لسه. ابعت صور أو فيديو الأول.")
        return
    if n < MIN_STICKERS:
        api.send_message(chat_id, f"الباكدج محتاج {MIN_STICKERS} ستيكرات على الأقل، ومعاك {n}. ابعت {MIN_STICKERS - n} كمان.")
        return
    try:
        blob = build_wastickers(sess.stickers, clean_title(sess.title), author=PACK_AUTHOR)
    except StickerError as exc:
        api.send_message(chat_id, f"مش قادر أجهز الباكدج: {exc}")
        return

    caption = (
        f"الباكدج جاهز: {n} ستيكر ✅\n\n"
        "طريقة الإضافة (مرة واحدة):\n"
        "١) نزّل الملف، وبعدين اضغط عليه واختار Share / مشاركة → Sticker maker.\n"
        "٢) من جوه Sticker maker اضغط Add to WhatsApp.\n"
        "٣) الستيكرات هتظهر في لوحة الستيكرات في واتساب.\n\n"
        f"لو التطبيق مش عندك: {STICKER_APP_URL}"
    )
    api.send_document(chat_id, "stickers.wastickers", blob, caption=caption,
                      mime="application/zip")
    if ai.get_section(chat_id) == "stickers":
        api.send_message(chat_id, AGAIN_TEXT, reply_markup=again_keyboard("stickers"))


def publish_telegram_set(chat_id: int) -> None:
    """Bonus: the same stickers as a native Telegram sticker set."""
    sess = session_for(chat_id)
    if len(sess.stickers) < 1:
        api.send_message(chat_id, "مفيش ستيكرات لسه. ابعت صور أو فيديو الأول.")
        return
    try:
        me = api.get_me()
        bot_username = me.get("username") or ""
        name = f"pack{chat_id}_{int(time.time())}_by_{bot_username}".lower()
        name = "".join(ch for ch in name if ch.isalnum() or ch == "_")
        while "__" in name:
            name = name.replace("__", "_")
        sticker_format = "animated" if sess.kind == "animated" else "static"
        uploaded = []
        for blob in sess.stickers[:MAX_STICKERS]:
            file_id = api.upload_sticker(chat_id, blob, sticker_format)
            uploaded.append({"sticker": file_id, "format": sticker_format, "emoji_list": ["🙂"]})
        api.create_sticker_set(chat_id, name, clean_title(sess.title), uploaded)
        api.send_message(chat_id, f"كمان باكدج تليجرام: https://t.me/addstickers/{name}")
    except (TelegramError, StickerError) as exc:
        api.send_message(chat_id, f"مش قادر أعمل باكدج تليجرام: {exc}")


# --------------------------------------------------------------------------- AI handlers


def handle_chat(chat_id: int, text: str) -> None:
    typing(chat_id)
    try:
        reply = ai.chat(chat_id, text)
    except ai.QuotaError:
        api.send_message(chat_id, QUOTA_TEXT)
        return
    except Exception:
        log.exception("chat failed")
        api.send_message(chat_id, ERROR_TEXT)
        return
    send_long(chat_id, reply)


def handle_vision(chat_id: int, photo: dict, caption: str) -> None:
    typing(chat_id)
    try:
        image = api.download_file(photo["file_id"])
    except TelegramError as exc:
        api.send_message(chat_id, f"مش قادر أنزّل الصورة من تليجرام: {exc}")
        return
    try:
        reply = ai.describe_image(chat_id, image, caption)
    except ai.QuotaError:
        api.send_message(chat_id, QUOTA_TEXT)
        return
    except Exception:
        log.exception("vision failed")
        api.send_message(chat_id, ERROR_TEXT)
        return
    send_long(chat_id, reply)


def handle_imagine(chat_id: int, prompt: str, from_menu: bool = False) -> None:
    if not prompt:
        api.send_message(chat_id, "اكتب وصف الصورة بعد الأمر، مثال:\n/imagine قطة بتشرب قهوة في قهوة بلدي")
        return
    typing(chat_id, "upload_photo")
    try:
        image = ai.make_image(prompt)
    except ai.QuotaError:
        api.send_message(chat_id, "في طلبات صور كتير دلوقتي، جرب بعد دقيقة.")
        return
    except Exception:
        log.exception("image generation failed")
        api.send_message(chat_id, ERROR_TEXT)
        return
    try:
        api.send_photo(chat_id, image, caption=f"🎨 {prompt[:200]}")
    except TelegramError as exc:
        api.send_message(chat_id, f"الصورة اتعملت بس معرفتش أبعتها: {exc}")
        return
    if from_menu:
        api.send_message(chat_id, AGAIN_TEXT, reply_markup=again_keyboard("image"))


def handle_document(chat_id: int, kind: str, request_text: str, from_menu: bool = False) -> None:
    if not request_text:
        example = "/pdf تقرير عن أسعار الحديد الشهر ده" if kind == "pdf" else "/excel جدول مصاريف شهرية بمعادلات تجميع"
        api.send_message(chat_id, f"اكتب المطلوب بعد الأمر، مثال:\n{example}")
        return
    if MACRO_RE.search(request_text):
        api.send_message(chat_id, MACRO_TEXT)
    typing(chat_id, "upload_document")
    api.send_message(chat_id, "جاري تجهيز الملف… ⏳")
    try:
        raw = ai.write_document_spec(chat_id, request_text, kind)
    except ai.QuotaError:
        api.send_message(chat_id, QUOTA_TEXT)
        return
    except Exception:
        log.exception("document spec failed")
        api.send_message(chat_id, ERROR_TEXT)
        return
    try:
        if kind == "pdf":
            spec = pdfgen.parse_spec(raw)
            blob = pdfgen.render_pdf(spec)
            filename = pdfgen.safe_filename(spec.get("title"), ".pdf", "document.pdf")
            caption = "الملف جاهز ✅"
        elif kind == "docx":
            spec = docxgen.parse_spec(raw)
            blob = docxgen.render_docx(spec)
            filename = docxgen.safe_filename(spec.get("title"), ".docx", "document.docx")
            caption = "الملف جاهز ✅"
        else:
            spec = xlsxgen.parse_spec(raw)
            blob = xlsxgen.build_workbook(spec)
            filename = pdfgen.safe_filename(spec.get("filename_hint"), ".xlsx", "workbook.xlsx")
            caption = "الملف جاهز — المعادلات بتحسب أول ما تفتحه في Excel ✅"
    except Exception:
        log.exception("document build failed")
        api.send_message(chat_id, "معرفتش أجهز الملف من المحتوى، جرب تصيغ الطلب بطريقة تانية.")
        return
    try:
        api.send_document(chat_id, filename, blob, caption=caption)
    except TelegramError as exc:
        api.send_message(chat_id, f"الملف اتعمل بس معرفتش أبعته: {exc}")
        return
    if from_menu:
        api.send_message(chat_id, AGAIN_TEXT, reply_markup=again_keyboard(kind))


# --------------------------------------------------------------------------- routing


def route_plain_text(chat_id: int, text: str) -> bool:
    """Route one plain-text message. Returns True when a handler took it."""
    section = ai.get_section(chat_id)
    doc = extract_doc_request(text)
    if doc is not None:
        was_menu = section in ("pdf", "xlsx", "docx")
        if was_menu:
            ai.set_section(chat_id, None)
        log.info("route=document/%s chat_id=%s", doc[0], chat_id)
        handle_document(chat_id, doc[0], doc[1], from_menu=was_menu)
        return True
    if section in ("pdf", "xlsx", "docx"):
        ai.set_section(chat_id, None)
        log.info("route=document/%s chat_id=%s", section, chat_id)
        handle_document(chat_id, section, text, from_menu=True)
        return True
    prompt = extract_image_prompt(text)
    if prompt is not None:
        was_menu = section == "image"
        if was_menu:
            ai.set_section(chat_id, None)
        log.info("route=imagine chat_id=%s", chat_id)
        handle_imagine(chat_id, prompt, from_menu=was_menu)
        return True
    if section == "image":
        ai.set_section(chat_id, None)
        log.info("route=imagine chat_id=%s", chat_id)
        handle_imagine(chat_id, text, from_menu=True)
        return True
    if section == "stickers":
        api.send_message(chat_id, "ابعت الصور أو الفيديوهات 🩹 ولما تخلص ابعت /done")
        return True
    if section == "search":
        ai.set_section(chat_id, None)
        log.info("route=search chat_id=%s", chat_id)
        handle_search(chat_id, text, from_menu=True)
        return True
    if section == "links":
        try:
            email = links.exchange_code(chat_id, text)
        except ValueError:
            api.send_message(chat_id, "الكود مش شغال. اتأكد إنك نسخته كله من الصفحة وجرب تاني.")
            return True
        ai.set_section(chat_id, None)
        api.send_message(chat_id, "اتربط ✅" + (f" ({email})" if email else ""))
        send_links(chat_id)
        return True
    sq = extract_search_request(text)
    if sq is not None:
        log.info("route=search chat_id=%s", chat_id)
        handle_search(chat_id, sq)
        return True
    log.info("route=chat chat_id=%s", chat_id)
    handle_chat(chat_id, text)
    return True
    return False


def handle_voice(chat_id: int, media: dict) -> None:
    """Voice note in -> transcribe -> route like text -> voice reply on top."""
    if not voice.voice_ready():
        api.send_message(chat_id, "الصوت مش متاح دلوقتي، ابعتلي كتابة.")
        return
    typing(chat_id, "record_voice")
    try:
        audio = api.download_file(media["file_id"])
    except TelegramError:
        api.send_message(chat_id, "مش قادر أنزّل الفويس من تليجرام، جرب تاني.")
        return
    transcript = voice.transcribe(audio)
    if not transcript:
        api.send_message(chat_id, "مسمعتش الرسالة كويس، جرب تاني بصوت أوضح.")
        return
    log.info("route=voice chat_id=%s", chat_id)
    captured: list[str] = []
    original = api.send_message

    def capture(cid: int, text: str, **kw):
        if cid == chat_id and text:
            captured.append(text)
        return original(cid, text, **kw)

    api.send_message = capture
    try:
        route_plain_text(chat_id, transcript)
    finally:
        api.send_message = original
    reply = captured[-1] if captured else ""
    if reply and len(reply) <= voice.MAX_TTS_CHARS and not reply.startswith(("الكود مش شغال",)):
        try:
            api.send_voice(chat_id, voice.speak(reply))
        except Exception:
            log.warning("voice reply failed for chat %s", chat_id)


def handle_message(msg: dict) -> None:
    chat_id = msg["chat"]["id"]
    if not is_allowed(chat_id):
        api.send_message(chat_id, DENIED_TEXT)
        return

    text = (msg.get("text") or "").strip()
    caption = (msg.get("caption") or "").strip()

    if text.startswith("/"):
        command = text.split()[0].split("@")[0].lower()
        argument = text[len(command):].strip()
        if command not in ("/done", "/clear"):  # sticker session survives /done and /clear
            ai.set_section(chat_id, None)
        if command in ("/start", "/help"):
            api.send_message(chat_id, WELCOME, reply_markup=menu_keyboard())
        elif command == "/menu":
            send_menu(chat_id)
        elif command == "/search":
            if not websearch.search_ready():
                api.send_message(chat_id, SOON_TEXT)
            elif argument:
                handle_search(chat_id, argument)
            else:
                ai.set_section(chat_id, "search")
                api.send_message(chat_id, SECTION_PROMPTS["search"])
            return
        elif command == "/links":
            if links.google_ready():
                send_links(chat_id)
            else:
                api.send_message(chat_id, SOON_TEXT)
        elif command in ("/imagine", "/صورة"):
            if argument:
                handle_imagine(chat_id, argument)
            else:
                ai.set_section(chat_id, "image")
                api.send_message(chat_id, SECTION_PROMPTS["image"])
        elif command == "/text":
            ai.set_section(chat_id, "chat")
            api.send_message(chat_id, SECTION_PROMPTS["chat"])
        elif command == "/audio":
            api.send_message(chat_id, "ابعتلي فويس نوت عادي وهفهمك وأرد عليك بصوتي 🎤")
        elif command in ("/videos", "/coding", "/montage"):
            api.send_message(chat_id, SOON_TEXT)
        elif command == "/mode":
            mode = ai.set_mode(chat_id, argument)
            if mode == "egyptian":
                api.send_message(chat_id, "تمام، هتكلم معاك بالمصري 😎")
            elif mode == "fosha":
                api.send_message(chat_id, "حسناً، سأتحدث معك باللغة العربية الفصحى.")
            else:
                api.send_message(chat_id, "اكتب /mode مصري أو /mode فصحى")
        elif command == "/pdf":
            if argument:
                handle_document(chat_id, "pdf", argument)
            else:
                ai.set_section(chat_id, "pdf")
                api.send_message(chat_id, SECTION_PROMPTS["pdf"])
        elif command in ("/excel", "/xlsx"):
            if argument:
                handle_document(chat_id, "xlsx", argument)
            else:
                ai.set_section(chat_id, "xlsx")
                api.send_message(chat_id, SECTION_PROMPTS["xlsx"])
        elif command in ("/word", "/docx"):
            if argument:
                handle_document(chat_id, "docx", argument)
            else:
                ai.set_section(chat_id, "docx")
                api.send_message(chat_id, SECTION_PROMPTS["docx"])
        elif command in ("/new", "/newchat", "/reset"):
            ai.reset_history(chat_id)
            api.send_message(chat_id, "بدأنا محادثة جديدة من الصفر. اتفضل 👌")
        elif command == "/done":
            build_and_send_pack(chat_id)
        elif command == "/clear":
            sess = session_for(chat_id)
            sess.stickers.clear()
            sess.kind = None
            api.send_message(chat_id, "مسحت اللي جمعته. ابعت صور جديدة.")
        elif command == "/pack":
            if not argument:
                api.send_message(chat_id, "اكتب الاسم بعد الأمر، مثال: /pack ستيكرات الشغل")
            else:
                sess = session_for(chat_id)
                sess.title = argument[:64]
                api.send_message(chat_id, f"تمام، اسم الباكدج: {sess.title}")
        elif command == "/tg":
            publish_telegram_set(chat_id)
        else:
            api.send_message(chat_id, UNKNOWN_TEXT)
        return

    if msg.get("photo"):
        if caption:
            handle_vision(chat_id, msg["photo"][-1], caption)
        else:
            add_media(chat_id, msg["photo"][-1], "static")
        return
    if msg.get("video"):
        add_media(chat_id, msg["video"], "animated", suffix=".mp4")
        return
    if msg.get("animation"):
        add_media(chat_id, msg["animation"], "animated", suffix=".mp4")
        return
    if msg.get("sticker"):
        add_media(chat_id, msg["sticker"], "static")
        return
    if msg.get("document"):
        doc = msg["document"]
        mime = (doc.get("mime_type") or "").lower()
        if mime.startswith("image/"):
            if caption:
                handle_vision(chat_id, doc, caption)
            else:
                add_media(chat_id, doc, "static")
        elif mime.startswith("video/"):
            suffix = os.path.splitext(doc.get("file_name") or "")[1] or ".mp4"
            add_media(chat_id, doc, "animated", suffix=suffix)
        else:
            api.send_message(chat_id, "ابعت صورة أو فيديو (أو ملف webp/png).")
        return

    if msg.get("voice") or msg.get("video_note"):
        handle_voice(chat_id, msg.get("voice") or msg.get("video_note"))
        return
    if msg.get("audio"):
        api.send_message(chat_id, "ابعتها كفويس نوت (من المايك) مش كملف صوتي.")
        return

    if text:
        if route_plain_text(chat_id, text):
            return

    api.send_message(chat_id, UNKNOWN_TEXT)


def dispatch(update: dict) -> None:
    try:
        callback = update.get("callback_query")
        if callback:
            handle_callback(callback)
            return
        message = update.get("message") or update.get("edited_message")
        if message:
            handle_message(message)
    except Exception:
        log.exception("failed to handle update")
        try:
            chat_id = (update.get("message") or {}).get("chat", {}).get("id")
            if chat_id:
                api.send_message(chat_id, ERROR_TEXT)
        except Exception:
            pass


# --------------------------------------------------------------------------- state sync


def sync_users_to_state() -> None:
    # State lives in a PRIVATE repo (GH_STATE_REPO), so full prefs incl. memory are safe.
    for chat_id, prefs in ai.PREFS.items():
        state.set_user(chat_id, prefs.to_json())


def restore_users_from_state() -> None:
    for chat_id_str, data in state.get_users().items():
        try:
            ai.PREFS[int(chat_id_str)] = ai.ChatPrefs.from_json(data or {})
        except (ValueError, TypeError):
            continue


def save_everything() -> None:
    sync_users_to_state()
    state.save()


# --------------------------------------------------------------------------- web


@app.get("/")
def health():
    return jsonify(status="ok", bot=bool(BOT_TOKEN))


@app.post("/webhook/<secret>")
def webhook(secret: str):
    if secret != SECRET:
        return jsonify(ok=False), 403
    header = request.headers.get("X-Telegram-Bot-Api-Secret-Token")
    if header and header != SECRET:
        return jsonify(ok=False), 403
    update = request.get_json(silent=True) or {}
    threading.Thread(target=dispatch, args=(update,), daemon=True).start()
    return jsonify(ok=True)


def ensure_webhook() -> None:
    if not (api and PUBLIC_URL):
        log.warning("webhook not registered (missing BOT_TOKEN or public URL); use --poll locally")
        return
    url = f"{PUBLIC_URL}/webhook/{SECRET}"
    try:
        api.set_webhook(url, secret_token=SECRET)
        log.info("webhook set to %s", url)
    except TelegramError as exc:
        log.error("setWebhook failed: %s", exc)


# --------------------------------------------------------------------------- polling


def poll_forever() -> None:
    if not api:
        raise SystemExit(NO_TOKEN)
    state.load()
    restore_users_from_state()
    state.periodic_saver(120)

    def on_term(signum, frame):  # GitHub ends the job with SIGTERM at the time limit
        log.info("SIGTERM received, saving state and exiting")
        save_everything()
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, on_term)
    signal.signal(signal.SIGINT, on_term)

    api.delete_webhook()
    offset = state.get_offset()
    log.info("polling for updates (offset=%s)", offset)
    while True:
        try:
            for update in api.get_updates(offset=offset, timeout=30):
                offset = update["update_id"] + 1
                state.set_offset(offset)
                dispatch(update)
        except TelegramError as exc:
            log.error("polling error: %s", exc)
            time.sleep(3)


if __name__ == "__main__":
    import sys

    if "--poll" in sys.argv or not PUBLIC_URL:
        poll_forever()
    else:
        ensure_webhook()
        app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "8080")))
else:  # imported by gunicorn
    threading.Thread(target=ensure_webhook, daemon=True).start()
