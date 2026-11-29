"""Small JSON state store that survives GitHub Actions restarts.

The bot process dies every ~6 hours (job time limit) and a fresh runner starts.
State (update offset + per-chat prefs) is committed to the `state` branch of a
PRIVATE repo through the GitHub contents API, so the next run picks up where this one left.

Outside Actions (local runs) state lives in a plain local file instead.
"""

from __future__ import annotations

import base64
import json
import logging
import os
import threading
import time

import requests

log = logging.getLogger("aibot.state")

STATE_FILE = os.environ.get("STATE_FILE", "state.json")
STATE_BRANCH = "state"
REPO = os.environ.get("GH_STATE_REPO") or os.environ.get("GITHUB_REPOSITORY", "")  # private state repo
TOKEN = os.environ.get("GH_STATE_TOKEN", "")
API = "https://api.github.com"

_lock = threading.Lock()
_state: dict = {"offset": None, "users": {}}
_dirty = False


def _remote_ready() -> bool:
    return bool(REPO and TOKEN)


def _headers() -> dict:
    return {
        "Authorization": f"Bearer {TOKEN}",
        "Accept": "application/vnd.github+json",
    }


def _ensure_branch() -> bool:
    try:
        ref = requests.get(f"{API}/repos/{REPO}/git/ref/heads/{STATE_BRANCH}", headers=_headers(), timeout=20)
        if ref.status_code == 200:
            return True
        main = requests.get(f"{API}/repos/{REPO}/git/ref/heads/main", headers=_headers(), timeout=20)
        main.raise_for_status()
        sha = main.json()["object"]["sha"]
        create = requests.post(
            f"{API}/repos/{REPO}/git/refs",
            headers=_headers(),
            json={"ref": f"refs/heads/{STATE_BRANCH}", "sha": sha},
            timeout=20,
        )
        return create.status_code in (200, 201)
    except requests.RequestException as exc:
        log.warning("cannot ensure state branch: %s", exc)
        return False


def load() -> None:
    """Populate the in-memory state from the state branch or the local file."""
    global _state
    data = None
    if _remote_ready():
        try:
            resp = requests.get(
                f"{API}/repos/{REPO}/contents/{STATE_FILE}?ref={STATE_BRANCH}",
                headers=_headers(), timeout=20,
            )
            if resp.status_code == 200:
                data = json.loads(base64.b64decode(resp.json()["content"]).decode("utf-8"))
        except Exception as exc:
            log.warning("remote state load failed: %s", exc)
    if data is None and os.path.exists(STATE_FILE):
        try:
            with open(STATE_FILE, encoding="utf-8") as fh:
                data = json.load(fh)
        except (OSError, ValueError) as exc:
            log.warning("local state load failed: %s", exc)
    if isinstance(data, dict):
        with _lock:
            _state["offset"] = data.get("offset")
            _state["users"] = data.get("users") if isinstance(data.get("users"), dict) else {}
        log.info("state loaded: offset=%s users=%d", _state["offset"], len(_state["users"]))


def save() -> bool:
    """Persist state. Best-effort: returns True on success."""
    global _dirty
    with _lock:
        payload = json.dumps({"offset": _state["offset"], "users": _state["users"]}, ensure_ascii=False)
    ok = False
    if _remote_ready():
        try:
            if _ensure_branch():
                get = requests.get(
                    f"{API}/repos/{REPO}/contents/{STATE_FILE}?ref={STATE_BRANCH}",
                    headers=_headers(), timeout=20,
                )
                body = {
                    "message": "bot state checkpoint",
                    "content": base64.b64encode(payload.encode("utf-8")).decode("ascii"),
                    "branch": STATE_BRANCH,
                }
                if get.status_code == 200:
                    body["sha"] = get.json()["sha"]
                put = requests.put(
                    f"{API}/repos/{REPO}/contents/{STATE_FILE}",
                    headers=_headers(), json=body, timeout=20,
                )
                ok = put.status_code in (200, 201)
                if not ok:
                    log.warning("state save HTTP %s: %s", put.status_code, put.text[:160])
        except requests.RequestException as exc:
            log.warning("remote state save failed: %s", exc)
    if not ok:
        try:
            with open(STATE_FILE, "w", encoding="utf-8") as fh:
                fh.write(payload)
            ok = True
        except OSError as exc:
            log.warning("local state save failed: %s", exc)
    if ok:
        _dirty = False
    return ok


def get_offset() -> int | None:
    with _lock:
        return _state["offset"]


def set_offset(offset: int) -> None:
    global _dirty
    with _lock:
        _state["offset"] = offset
        _dirty = True


def get_users() -> dict:
    with _lock:
        return dict(_state["users"])


def set_user(chat_id: int, data: dict) -> None:
    global _dirty
    with _lock:
        _state["users"][str(chat_id)] = data
        _dirty = True


def periodic_saver(interval: int = 20 * 60) -> threading.Thread:
    def loop() -> None:
        while True:
            time.sleep(interval)
            if _dirty:
                log.info("periodic state save")
                save()

    thread = threading.Thread(target=loop, daemon=True)
    thread.start()
    return thread
