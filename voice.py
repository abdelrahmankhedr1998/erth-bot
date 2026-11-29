"""Voice notes: understand his voice (STT) and reply with a voice note (TTS).

Providers (free, no card):
  - STT: Cloudflare Workers AI whisper-large-v3-turbo (base64 JSON input), inside
    the same 10k neurons/day free quota as chat. Verified on Egyptian Arabic.
  - TTS: edge-tts, Microsoft Edge neural voices, free, voice ar-EG-ShakirNeural.
    Output is converted to OGG/OPUS with ffmpeg so Telegram shows a voice bubble.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import subprocess
import tempfile

import edge_tts
import requests

log = logging.getLogger("aibot.voice")

CF_WHISPER = "@cf/openai/whisper-large-v3-turbo"
TTS_VOICES = ("ar-EG-ShakirNeural", "ar-EG-SalmaNeural")
MAX_TTS_CHARS = 700  # keep voice notes short; longer replies stay text-only


def voice_ready() -> bool:
    return bool(os.environ.get("CF_API_TOKEN") and os.environ.get("CF_ACCOUNT_ID"))


def _ffmpeg(args: list[str]) -> bool:
    try:
        return subprocess.run(["ffmpeg", "-y", "-loglevel", "error"] + args,
                              capture_output=True, timeout=60).returncode == 0
    except Exception as exc:
        log.warning("ffmpeg unavailable: %s", exc)
        return False


def _to_wav16k(data: bytes) -> bytes | None:
    with tempfile.NamedTemporaryFile(suffix=".bin", delete=False) as src:
        src.write(data)
        src_path = src.name
    dst_path = src_path + ".wav"
    try:
        if _ffmpeg(["-i", src_path, "-ar", "16000", "-ac", "1", dst_path]):
            with open(dst_path, "rb") as f:
                return f.read()
    finally:
        for p in (src_path, dst_path):
            try:
                os.unlink(p)
            except OSError:
                pass
    return None


def transcribe(audio_bytes: bytes) -> str:
    """Voice note bytes (ogg/opus from Telegram) -> Arabic text. '' on failure."""
    token = os.environ.get("CF_API_TOKEN", "")
    account = os.environ.get("CF_ACCOUNT_ID", "")
    if not (token and account):
        return ""
    wav = _to_wav16k(audio_bytes)
    payload = base64.b64encode(wav or audio_bytes).decode()
    try:
        resp = requests.post(
            f"https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{CF_WHISPER}",
            data=json.dumps({"audio": payload}),
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            timeout=90,
        )
    except requests.RequestException as exc:
        log.warning("whisper request failed: %s", exc)
        return ""
    if resp.status_code != 200:
        log.warning("whisper HTTP %s", resp.status_code)
        return ""
    return (resp.json().get("result", {}).get("text") or "").strip()


def speak(text: str) -> bytes:
    """Arabic text -> OGG/OPUS voice note bytes."""
    text = text.strip()[:MAX_TTS_CHARS]
    if not text:
        raise ValueError("nothing to say")
    with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tmp:
        mp3_path = tmp.name
    ogg_path = mp3_path + ".ogg"
    try:
        for v in TTS_VOICES:
            try:
                asyncio.run(edge_tts.Communicate(text, voice=v).save(mp3_path))
                break
            except Exception as e:
                log.warning("edge-tts voice %s failed: %s", v, e)
        else:
            return None
        if not _ffmpeg(["-i", mp3_path, "-c:a", "libopus", "-b:a", "32k", ogg_path]):
            with open(mp3_path, "rb") as f:  # fall back to mp3; Telegram still plays it
                return f.read()
        with open(ogg_path, "rb") as f:
            return f.read()
    finally:
        for p in (mp3_path, ogg_path):
            try:
                os.unlink(p)
            except OSError:
                pass
