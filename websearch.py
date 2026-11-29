"""Web search + page reading for the bot (بحث في النت).

Providers (all free, no card):
  - Search: Tavily API, key from TAVILY_API_KEY. Free plan: 1,000 credits/month,
    1 credit per basic search (app.tavily.com).
  - Page fetch: r.jina.ai reader proxy, keyless (~20 req/min). Falls back to the
    Tavily snippet when a page cannot be fetched.

Every answer ends with the links actually used, so replies stay verifiable.
"""

from __future__ import annotations

import logging
import os

import requests

log = logging.getLogger("aibot.websearch")

TAVILY_URL = "https://api.tavily.com/search"
JINA_READER = "https://r.jina.ai/"
MAX_PAGE_CHARS = 6000
MAX_RESULTS = 4


def search_ready() -> bool:
    return bool(os.environ.get("TAVILY_API_KEY"))


def tavily_search(query: str, max_results: int = MAX_RESULTS) -> list[dict]:
    key = os.environ.get("TAVILY_API_KEY", "")
    if not key:
        raise RuntimeError("no TAVILY_API_KEY")
    resp = requests.post(TAVILY_URL, json={
        "api_key": key,
        "query": query,
        "max_results": max_results,
        "search_depth": "basic",
    }, timeout=30)
    resp.raise_for_status()
    return resp.json().get("results", [])


def fetch_page(url: str) -> str:
    """Readable text of one page via the Jina reader. Empty string on failure."""
    try:
        resp = requests.get(JINA_READER + url, timeout=40)
        if resp.status_code == 200:
            return resp.text[:MAX_PAGE_CHARS]
        log.info("jina reader HTTP %s for %s", resp.status_code, url[:80])
    except requests.RequestException as exc:
        log.info("jina reader failed: %s", exc)
    return ""


def gather(query: str) -> tuple[list[dict], str]:
    """Search, then read the top pages. Returns (results, grounding text)."""
    results = tavily_search(query)
    if not results:
        return [], ""
    parts = []
    for r in results[:2]:  # read at most two pages fully
        text = fetch_page(r.get("url", ""))
        if text:
            parts.append(f"محتوى صفحة {r.get('title','')}:\n{text}")
    if not parts:  # fall back to snippets so the answer is still grounded
        parts = [f"مقتطف من {r.get('title','')}: {r.get('content','')}" for r in results]
    return results, "\n\n".join(parts)


ANSWER_PROMPT = (
    "أنت «إيرث». صاحبك سألك سؤال بحث وده اللي لقيته على النت. جاوبه بالعامية المصرية، "
    "مختصر ومفيد، ومبني على المعلومات دي بس. لو المعلومات مش كفاية أو قديمة قوله بصراحة. "
    "متحطش روابط في الرد — هتضاف لوحدها في الآخر.\n\n"
    "سؤاله: {query}\n\nاللي اتلاقى على النت:\n{grounding}"
)
