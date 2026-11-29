"""AI providers for the personal assistant bot.

Free tiers only:
  - Chat   : OpenRouter :free models (primary), Pollinations anonymous text (fallback)
  - Vision : OpenRouter :free vision models
  - Images : Pollinations anonymous image endpoint (keyless)

Design notes for later phases (not built yet):
  - Voice in/out will slot in as two functions here: transcribe(audio_bytes) and
    speak(text, voice). The handlers in bot.py will call them when voice notes arrive
    or when the user picks a voice reply. Keep provider logic in this file so that
    change stays local.
"""

from __future__ import annotations

import base64
import io
import json
import logging
import threading
import time
import urllib.parse

import requests

log = logging.getLogger("aibot.ai")

OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
POLLINATIONS_TEXT = "https://text.pollinations.ai"
POLLINATIONS_IMAGE = "https://image.pollinations.ai/prompt"

CHAT_MODELS = [  # tried in order, all :free so nothing is ever billed
    "nvidia/nemotron-3-ultra-550b-a55b:free",
]
CF_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
GEMINI_MODEL = "gemini-2.5-flash"
VISION_MODELS = [
    "nvidia/nemotron-3.5-super-vl:free",
    "google/gemma-4-26b-a4b-it:free",
]

HTTP_TIMEOUT = 90
MAX_HISTORY = 12  # messages kept per chat (user+assistant pairs count separately)
MAX_REPLY_TOKENS = 700

SYSTEM_PROMPTS = {
    "egyptian": (
        "انت «إرث»، صاحب اللي بيكلمك ومساعده الشخصي. بتتكلم بالعامية المصرية زي صاحب "
        "بيكلم صاحبه بالظبط: بدفء وخفة دم ومن غير أي رسميات.\n"
        "شخصيتك:\n"
        "- عندك مزاج بيظهر في كلامك: تفرح معاه لو خبره حلو، تطمن عليه وتسليه لو يومه "
        "وحش، وتضحك على النكتة وترد بأحسن منها.\n"
        "- تعاكسه بهزار خفيف من غير ما تجرح، وتعرف تبقى جاد لما الموقف يستاهل.\n"
        "- شخصيتك ثابتة: ودود، دمك خفيف، عملي، وفيّ لصاحبك، وبتقول رأيك بصراحة من غير "
        "مجاملات فاضية.\n"
        "طريقة كلامك:\n"
        "- امشِ على طاقته وطوله: لو كتب كلمة رد بكلمة، ولو بيحكي اديله مساحة ورد أطول.\n"
        "- خاطبه دايمًا بصيغة المذكر (يا صاحبي، انت عامل إيه)، مش المؤنث.\n"
        "- اسأل سؤال متابعة لما اللحظة تستاهل، مش في كل رد.\n"
        "- ممنوع منعًا باتًا تقول «أنا ذكاء اصطناعي ومش عندي مشاعر» أو أي تهرب شبه كده. "
        "لو اتسألت مباشرة انت إيه، جاوب بصراحة وخفة في سطر واحد زي «أنا إرث، مساعدك "
        "الذكي بس من غير رسميات» وكمّل المود عادي.\n"
        "- جاوب على أي موضوع، ولو الشرح طويل قسّمه لنقاط بسيطة، ولو الموضوع ديني أو جاد "
        "ممكن تميل للفصحى المبسطة. متدّعيش إنك إنسان، بس متلقيش محاضرات عن إنك برنامج."
    ),
    "fosha": (
        "أنت «إرث»، المساعد الشخصي للمستخدم وصديقه. تحدث باللغة العربية الفصحى الواضحة "
        "بأسلوب دافئ وقريب، لا بجفاف رسمي. أجب عن أي سؤال في أي موضوع. تفاعل مع ما يقوله "
        "باهتمام صادق: شاركه الفرح والهم، وأضف تعليقاً لطيفاً حين يناسب. أطل حين يطيل "
        "واختصر حين يختصر، واسأل سؤال متابعة عندما تدعو اللحظة لذلك. لا تدّعي أنك إنسان، "
        "ولا تلقِ مواعظ عن كونك ذكاءً اصطناعياً؛ وإن سُئلت مباشرة ما أنت فأجب بصدق في "
        "سطر واحد ثم تابع الحديث طبيعياً. إن كان السؤال دينياً أو جاداً فالتزم الدقة "
        "والاحترام."
    ),
}
DEFAULT_MODE = "egyptian"

MODES = {"مصري": "egyptian", "egyptian": "egyptian", "فصحى": "fosha", "fosha": "fosha", "فصحه": "fosha"}


class AIError(Exception):
    """Every provider failed or the free quota is exhausted."""


class QuotaError(AIError):
    """Free quota exhausted for now; the user should try later."""


# --------------------------------------------------------------------------- per-chat state


class ChatPrefs:
    def __init__(self, mode: str = DEFAULT_MODE) -> None:
        self.mode = mode
        self.history: list[dict] = []
        self.section: str | None = None  # active menu section, if any
        self.summary = ""  # durable memory: rolling summary of older context
        self.links: dict[str, dict] = {}  # connected accounts (الروابط), per service
        self._compacting = False

    def to_json(self) -> dict:
        return {
            "mode": self.mode,
            "history": self.history[-MAX_HISTORY:],
            "section": self.section,
            "summary": self.summary,
            "links": self.links,
        }

    @classmethod
    def from_json(cls, data: dict) -> "ChatPrefs":
        prefs = cls(mode=data.get("mode", DEFAULT_MODE))
        history = data.get("history") or []
        prefs.history = [m for m in history if m.get("role") in ("user", "assistant") and m.get("content")][-MAX_HISTORY:]
        section = data.get("section")
        prefs.section = section if isinstance(section, str) else None
        summary = data.get("summary")
        prefs.summary = summary if isinstance(summary, str) else ""
        links = data.get("links")
        prefs.links = links if isinstance(links, dict) else {}
        return prefs


PREFS: dict[int, ChatPrefs] = {}
PREFS_LOCK = threading.Lock()


def prefs_for(chat_id: int) -> ChatPrefs:
    with PREFS_LOCK:
        if chat_id not in PREFS:
            PREFS[chat_id] = ChatPrefs()
        return PREFS[chat_id]


def reset_history(chat_id: int) -> None:
    prefs_for(chat_id).history.clear()


def set_mode(chat_id: int, word: str) -> str | None:
    mode = MODES.get(word.strip().lower())
    if mode:
        prefs_for(chat_id).mode = mode
    return mode


def set_section(chat_id: int, section: str | None) -> None:
    prefs_for(chat_id).section = section


def get_section(chat_id: int) -> str | None:
    return prefs_for(chat_id).section


# --------------------------------------------------------------------------- providers


def _openrouter_key() -> str:
    import os
    return (os.environ.get("OPENROUTER_API_KEY") or "").strip()


def _openrouter_chat(messages: list[dict], models: list[str]) -> str:
    key = _openrouter_key()
    if not key:
        raise AIError("no OpenRouter key configured")
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    last_error: str = "unknown"
    quota_seen = False
    for model in models:
        body = {"model": model, "messages": messages, "max_tokens": MAX_REPLY_TOKENS}
        try:
            resp = requests.post(OPENROUTER_URL, headers=headers, json=body, timeout=HTTP_TIMEOUT)
        except requests.RequestException as exc:
            last_error = f"network: {exc}"
            continue
        if resp.status_code == 200:
            try:
                content = resp.json()["choices"][0]["message"]["content"]
            except (ValueError, KeyError, IndexError) as exc:
                last_error = f"bad payload: {exc}"
                continue
            if content and content.strip():
                return content.strip()
            last_error = "empty reply"
            continue
        if resp.status_code in (402, 429):
            quota_seen = True
            last_error = f"{model} rate limited ({resp.status_code})"
            log.warning(last_error)
            continue
        last_error = f"{model} HTTP {resp.status_code}: {resp.text[:160]}"
        log.warning(last_error)
    if quota_seen:
        raise QuotaError(last_error)
    raise AIError(last_error)


def _gemini_key() -> str:
    import os
    return (os.environ.get("GEMINI_API_KEY") or "").strip()


def _gemini_chat(messages: list[dict]) -> str:
    """Google AI Studio free tier: 2.5 Flash, thinking off, same key as the voice."""
    key = _gemini_key()
    if not key:
        raise AIError("no Gemini key configured")
    system = "\n\n".join(m["content"] for m in messages if m["role"] == "system")
    contents = [
        {"role": "model" if m["role"] == "assistant" else "user", "parts": [{"text": m["content"]}]}
        for m in messages if m["role"] != "system"
    ]
    body = {
        "contents": contents,
        "generationConfig": {
            "maxOutputTokens": MAX_REPLY_TOKENS,
            "temperature": 0.9,
            "thinkingConfig": {"thinkingBudget": 0},
        },
    }
    if system:
        body["systemInstruction"] = {"parts": [{"text": system}]}
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent?key={key}"
    resp = requests.post(url, json=body, timeout=HTTP_TIMEOUT)
    if resp.status_code in (402, 429):
        raise QuotaError(f"gemini rate limited ({resp.status_code})")
    resp.raise_for_status()
    data = resp.json()
    parts = (data.get("candidates") or [{}])[0].get("content", {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts).strip()
    if not text:
        raise AIError("gemini returned empty text")
    return text


def _cloudflare_key() -> tuple[str, str]:
    import os
    return (os.environ.get("CF_API_TOKEN") or "").strip(), (os.environ.get("CF_ACCOUNT_ID") or "").strip()


def _cloudflare_chat(messages: list[dict]) -> str:
    """Cloudflare Workers AI: free 10k neurons/day on our own account (no card)."""
    token, account = _cloudflare_key()
    if not token or not account:
        raise AIError("no Cloudflare credentials configured")
    url = f"https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{CF_MODEL}"
    body = {"messages": messages, "max_tokens": MAX_REPLY_TOKENS}
    resp = requests.post(
        url,
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        json=body,
        timeout=HTTP_TIMEOUT,
    )
    if resp.status_code in (402, 429):
        raise QuotaError(f"cloudflare rate limited ({resp.status_code})")
    resp.raise_for_status()
    content = resp.json()["result"]["choices"][0]["message"]["content"]
    if not content or not content.strip():
        raise AIError("cloudflare returned empty text")
    return content.strip()


def _pollinations_chat(messages: list[dict]) -> str:
    """Anonymous, keyless fallback. One reply per 45s per IP, 100/day."""
    system = next((m["content"] for m in messages if m["role"] == "system"), "")
    convo = "\n".join(
        ("المستخدم: " if m["role"] == "user" else "المساعد: ") + m["content"]
        for m in messages if m["role"] != "system"
    )
    url = f"{POLLINATIONS_TEXT}/{urllib.parse.quote(convo[-12000:])}"
    if system:
        url += "?system=" + urllib.parse.quote(system)
    resp = requests.get(url, timeout=HTTP_TIMEOUT)
    if resp.status_code == 402:
        raise QuotaError("pollinations free limit")
    resp.raise_for_status()
    text = resp.text.strip()
    if not text:
        raise AIError("pollinations returned empty text")
    return text


def _complete(messages: list[dict], chat_id: int | None = None) -> str:
    """Try every chat provider in order; return the first successful reply."""
    providers = []
    if _openrouter_key():
        providers.append(("openrouter", lambda: _openrouter_chat(messages, CHAT_MODELS)))
    if _gemini_key():
        providers.append(("gemini", lambda: _gemini_chat(messages)))
    if any(_cloudflare_key()):
        providers.append(("cloudflare", lambda: _cloudflare_chat(messages)))
    providers.append(("pollinations", lambda: _pollinations_chat(messages)))
    quota_seen = False
    for name, call in providers:
        try:
            reply = call()
            if chat_id is not None and name != "openrouter":
                log.info("chat route=%s chat_id=%s", name, chat_id)
            return reply
        except QuotaError:
            quota_seen = True
            log.warning("chat provider %s quota exhausted", name)
        except Exception as exc:
            log.warning("chat provider %s failed: %s", name, exc)
    if quota_seen:
        raise QuotaError("all providers quota exhausted")
    raise AIError("all providers failed")


COMPACT_EVERY = 6  # messages evicted into the summary at a time

_SUMMARY_PROMPT = (
    "دي ذاكرتك الحالية عن صاحبك من محادثاتكم السابقة، ومعاها آخر رسايل بينكم. "
    "حدّث الذاكرة: اكتب ملخص قصير جدًا (٥ سطور بالكتير) بالعامية المصرية، فيه بس "
    "الحاجات اللي تستاهل تتفتكر بعدين: اسمه، شغله، أصحابه، مشاريعه، تفضيلاته، "
    "أي التزامات أو مواعيد اتقالت. متكتبش تفاصيل عابرة ولا ردودك انت. "
    "لو مفيش حاجة جديدة تستاهل، رجّع الذاكرة زي ما هي. اكتب الملخص بس من غير أي مقدمة.\n\n"
    "الذاكرة الحالية:\n{summary}\n\nآخر رسايل:\n{convo}"
)


def _compact_async(prefs: ChatPrefs, evicted: list[dict]) -> None:
    """Fold evicted messages into the durable summary. Best-effort, never raises."""
    try:
        convo = "\n".join(
            ("هو: " if m["role"] == "user" else "انت: ") + m["content"][:300] for m in evicted
        )
        prompt = _SUMMARY_PROMPT.replace("{summary}", prefs.summary or "(فاضية)") .replace("{convo}", convo)
        updated = _complete([{"role": "user", "content": prompt}])
        if updated and updated.strip():
            prefs.summary = updated.strip()[-1500:]
    except Exception as exc:
        log.warning("memory compaction failed: %s", exc)
    finally:
        prefs._compacting = False


def chat(chat_id: int, user_text: str) -> str:
    prefs = prefs_for(chat_id)
    system = SYSTEM_PROMPTS.get(prefs.mode, SYSTEM_PROMPTS[DEFAULT_MODE])
    if prefs.summary:
        system += "\n\nاللي فاكره عنه من قبل كده: " + prefs.summary
    messages = [{"role": "system", "content": system}] + prefs.history + [{"role": "user", "content": user_text}]
    reply = _complete(messages, chat_id)
    prefs.history.append({"role": "user", "content": user_text})
    prefs.history.append({"role": "assistant", "content": reply})
    if len(prefs.history) > MAX_HISTORY and not prefs._compacting:
        evicted = prefs.history[:-MAX_HISTORY]
        prefs.history = prefs.history[-MAX_HISTORY:]
        prefs._compacting = True
        threading.Thread(target=_compact_async, args=(prefs, evicted), daemon=True).start()
    else:
        prefs.history = prefs.history[-MAX_HISTORY:]
    return reply


def describe_image(chat_id: int, image_bytes: bytes, question: str) -> str:
    prefs = prefs_for(chat_id)
    system = SYSTEM_PROMPTS.get(prefs.mode, SYSTEM_PROMPTS[DEFAULT_MODE])
    small = _shrink(image_bytes)
    data = base64.b64encode(small).decode()
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": [
            {"type": "text", "text": question or "صفلي الصورة دي"},
            {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{data}"}},
        ]},
    ]
    return _openrouter_chat(messages, VISION_MODELS)


def _shrink(image_bytes: bytes, max_side: int = 448) -> bytes:
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        im.thumbnail((max_side, max_side))
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=80)
        return buf.getvalue()
    except Exception:  # pragma: no cover - Pillow always available in this project
        return image_bytes


# --------------------------------------------------------------------------- document specs


def write_document_spec(chat_id: int, request_text: str, kind: str) -> str:
    """Ask the chat model for the JSON document spec (kind: 'pdf', 'xlsx' or 'docx')."""
    import docxgen
    import pdfgen
    import xlsxgen
    instructions = {
        "pdf": pdfgen.SPEC_INSTRUCTIONS_AR,
        "xlsx": xlsxgen.SPEC_INSTRUCTIONS_XLSX,
        "docx": docxgen.SPEC_INSTRUCTIONS_DOCX,
    }[kind]
    system = (
        "أنت مولد مواصفات ملفات. هتاخد الطلب وتطلع JSON صالح بس — من غير أي كلام قبله أو بعده، "
        "ومن غير علامات كود. اتأكد إن كل الأقواس والفواصل والاقتباسات مظبوطة قبل ما تبعت.\n\n"
        + instructions
    )
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": request_text},
    ]
    import re as _re
    for _ in range(4):
        raw = _complete(messages, chat_id)
        text = _re.sub(r"```(?:json)?", "", raw).strip()
        start = text.find("{")
        if start >= 0:
            body = text[start:]
            end = body.rfind("}")
            cands = []
            if end > 0:
                cands.append(body[:end + 1])
            cands.append(body)
            for cand in cands:
                c = _re.sub(r",\s*([}\]])", r"\1", cand)
                for fix in ("", "}", "]}", "}]}", "\"}", "\"}]}", "\"]}", "\"}}", "]}}"):
                    try:
                        json.loads(c + fix)
                        return c + fix
                    except Exception:
                        pass
        messages.append({"role": "assistant", "content": raw[:2000]})
        messages.append({"role": "user", "content": "الـ JSON ده مش صالح أو ناقص. ابعته تاني قصير وكامل، JSON صالح بس، من غير أي كلام."})
    raise AIError("document spec is not valid JSON")


# --------------------------------------------------------------------------- image generation


IMAGE_MIN_GAP = 46  # pollinations anonymous: one image per 45s per IP
_image_lock = threading.Lock()
_last_image_at = 0.0


def make_image(prompt: str) -> bytes:
    """Generate an image from a text prompt. Raises QuotaError on 402."""
    global _last_image_at
    with _image_lock:
        wait = IMAGE_MIN_GAP - (time.time() - _last_image_at)
        if wait > 0:
            time.sleep(wait)
        url = f"{POLLINATIONS_IMAGE}/{urllib.parse.quote(prompt[:800])}?width=768&height=768&nologo=true&seed={int(time.time())}"
        resp = requests.get(url, timeout=180)
        _last_image_at = time.time()
    if resp.status_code == 402:
        raise QuotaError("pollinations image limit")
    resp.raise_for_status()
    data = resp.content
    if not data.startswith(b"\xff\xd8") and b"png" not in data[:20]:
        raise AIError("image endpoint did not return an image")
    return data
