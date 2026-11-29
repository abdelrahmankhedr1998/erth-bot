"""Account connectors (الروابط). First connector: Google (Drive, Sheets, Gmail).

OAuth without a server: the bot polls on GitHub Actions, so Google redirects to a
static GitHub Pages page (docs/auth.html) that shows the authorization code; the
user pastes it back into the chat and we exchange it for tokens over plain REST.

Tokens live per user in the PRIVATE state repo (via ai.ChatPrefs.links). Never log
token values. The connector interface (auth_url / exchange_code / status /
disconnect) is generic so token-based services (GitHub, Notion, Cloudflare) and
other OAuth providers (Meta, Canva) slot in as new Connector instances.
"""

from __future__ import annotations

import logging
import os
import time
import urllib.parse

import requests

import ai
import state

log = logging.getLogger("aibot.links")

REDIRECT_URI = "https://stickerbot-instinct.github.io/sticker-bot/auth.html"
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"
USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"

SCOPES = " ".join([
    "openid",
    "email",
    "https://www.googleapis.com/auth/drive.readonly",
    "https://www.googleapis.com/auth/spreadsheets.readonly",
    "https://www.googleapis.com/auth/gmail.readonly",
])

# in-memory access-token cache: {chat_id: (access_token, expires_at_epoch)}
_ACCESS: dict[int, tuple[str, float]] = {}


def google_ready() -> bool:
    return bool(os.environ.get("GOOGLE_CLIENT_ID") and os.environ.get("GOOGLE_CLIENT_SECRET"))


def _link_store(chat_id: int) -> dict:
    prefs = ai.prefs_for(chat_id)
    return prefs.links.setdefault("google", {})


def status(chat_id: int) -> dict:
    """{} when not connected; otherwise {'email': ..., 'connected_at': ...}."""
    data = _link_store(chat_id)
    return data if data.get("refresh_token") else {}


def auth_url(chat_id: int) -> str:
    params = {
        "client_id": os.environ["GOOGLE_CLIENT_ID"],
        "redirect_uri": REDIRECT_URI,
        "response_type": "code",
        "scope": SCOPES,
        "access_type": "offline",
        "prompt": "consent",
        "state": str(chat_id),
    }
    return f"{AUTH_URL}?{urllib.parse.urlencode(params)}"


def exchange_code(chat_id: int, code: str) -> str:
    """Swap the pasted code for a refresh token. Returns the connected email."""
    resp = requests.post(TOKEN_URL, data={
        "code": code.strip(),
        "client_id": os.environ["GOOGLE_CLIENT_ID"],
        "client_secret": os.environ["GOOGLE_CLIENT_SECRET"],
        "redirect_uri": REDIRECT_URI,
        "grant_type": "authorization_code",
    }, timeout=30)
    if resp.status_code != 200:
        log.warning("google code exchange failed: HTTP %s", resp.status_code)
        raise ValueError("bad code")
    payload = resp.json()
    refresh = payload.get("refresh_token")
    if not refresh:
        raise ValueError("no refresh token returned")
    access = payload.get("access_token", "")
    email = ""
    if access:
        try:
            info = requests.get(USERINFO_URL, headers={"Authorization": f"Bearer {access}"}, timeout=20)
            if info.status_code == 200:
                email = info.json().get("email", "")
        except requests.RequestException:
            pass
    _link_store(chat_id).update({
        "refresh_token": refresh,
        "email": email,
        "connected_at": int(time.time()),
    })
    if access:
        _ACCESS[chat_id] = (access, time.time() + int(payload.get("expires_in", 3500)))
    state.set_user(chat_id, ai.prefs_for(chat_id).to_json())
    state.save()
    return email


def disconnect(chat_id: int) -> None:
    prefs = ai.prefs_for(chat_id)
    prefs.links.pop("google", None)
    _ACCESS.pop(chat_id, None)
    state.set_user(chat_id, prefs.to_json())
    state.save()


def _access_token(chat_id: int) -> str:
    cached = _ACCESS.get(chat_id)
    if cached and cached[1] > time.time() + 60:
        return cached[0]
    refresh = _link_store(chat_id).get("refresh_token")
    if not refresh:
        raise ValueError("not connected")
    resp = requests.post(TOKEN_URL, data={
        "refresh_token": refresh,
        "client_id": os.environ["GOOGLE_CLIENT_ID"],
        "client_secret": os.environ["GOOGLE_CLIENT_SECRET"],
        "grant_type": "refresh_token",
    }, timeout=30)
    if resp.status_code != 200:
        log.warning("google token refresh failed: HTTP %s", resp.status_code)
        raise ValueError("refresh failed")
    payload = resp.json()
    token = payload["access_token"]
    _ACCESS[chat_id] = (token, time.time() + int(payload.get("expires_in", 3500)))
    return token


def recent_drive_files(chat_id: int, limit: int = 5) -> list[str]:
    token = _access_token(chat_id)
    resp = requests.get(DRIVE_FILES_URL, headers={"Authorization": f"Bearer {token}"}, params={
        "pageSize": limit,
        "fields": "files(name,modifiedTime)",
        "orderBy": "modifiedTime desc",
    }, timeout=30)
    resp.raise_for_status()
    return [f.get("name", "ملف") for f in resp.json().get("files", [])]
