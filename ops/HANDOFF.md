# ERTH handoff (no secrets in this file)
Bot: @erth_egy_bot. Worker: https://erth-bot.erth-bot.workers.dev. Repo (public): github.com/abdelrahmankhedr1998/erth-bot

## Setup
- Clone/push with the vault item "GitHub token (ERTH)": git clone https://x-access-token:<TOKEN>@github.com/abdelrahmankhedr1998/erth-bot.git
- Deploy: python3 app/build.py && node --check worker.js && python3 ops/deploy.py (expects key files in /tmp, see below; prints 200 three times).
- deploy.py reads secrets from /tmp files that exist only in the original workspace: bot token (vault "Telegram bot token (Earth)"), groq (vault "Groq API key"), gemini (vault "Google AI Studio (Gemini API key)"), openrouter (vault "OpenRouter API key (his account)"), z.ai, nvidia (vault "NVIDIA API key (Earth bot)"), hf token, tavily, cf tokens, owner_id (his chat id, one line), ws_secret (admin header value, random; redeploy regenerates only if missing). If /tmp files are missing, Worker secrets cannot be read back: re-create each from the vault, and make a new Cloudflare API token (vault "Cloudflare (Earth bot)" login) with Workers + KV edit.
- OWNER_CHAT_ID is a plain_text binding set by deploy.py (owner only controls admin). Worker env is the only place it lives.
- Cron every 10 min (health check, ack sweep). KV namespace BOT_STATE id 2fc219cf11aa4ec2b3f628b58f2fb170, free limit 1000 writes/day (/health/run shows count).
- Admin test calls: header x-admin. App API: POST /app/api?chat_id=<fake> {a:newconv}->{id}; {a:chat,cid,text}. NEVER use /qa/real with fake ids.
- Fake test chat ids: 99000xxx / 99001xxx / 99002xxx. 99000790 is the site test chat (conversation id in ops/c790.example may be stale; make a new one).
- Helpers: ops/audit.py (runs every command), ops/cap2.py (site screenshots), ops/pwa.py, ops/emut.py (Chrome tests via websocket).
- APK: workflow builds com.erth.app2, signing key in repo secrets (cert sha256 8b8d2cf5...5914). URL .../releases/download/apk-latest/erth.apk.

## Done and verified (fake chats)
All 73 commands audited, agent mode, permanent memory + conversation recall, device link short code, emulator, ack cleanup, owner id moved to env, per-user daily quotas (img30 site6 doc20 agent10 code25, owner exempt), /app/redeem rate limit, draft /terms and /privacy, /run message, /rebar (/حديد) steel weight calculator (d^2/162).

## Open
1. Real-image retest: image quota (Cloudflare Workers AI 10k neurons/day) exhausted, HF Space not responding. Procedure: curl image gen on fake chat; if it works: chat 99000790, /site مجمع السعادة السكني (curl -m 118), screenshots with cap2.py, then "طوّر الصفحة", then counter-site regression. Which slug is his existing site: KV sites:<owner chat id>.
2. Not tested on his phone: mic/call, emulator file picker, short-code flow, agent site-approval.
3. Keys pending via vault links: SiliconFlow, ModelScope. WhatsApp: only Meta Cloud API is ToS-safe, he refuses personal Facebook; no decision.
4. Capabilities missing: Document Control register, BOQ/QS quantities, BBS tables, DXF reader, advanced broker CRM follow-ups.
## Commercial gaps
Owner id still exists in old git history (public); rotate by making repo private or rewriting history.
Public repo and Actions logs; no signup/invite system (ALLOWED_CHAT_IDS only); keyword memory (no embeddings); free-tier providers only; terms/privacy are drafts needing a lawyer; KV write limit.
