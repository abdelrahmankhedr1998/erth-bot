# Ops notes (no secrets)

- Worker `erth-bot` (Cloudflare account 0f07f304eaf75600b2d422978ede0cb9), bot @erth_egy_bot, display name "إرث | ERTH".
- Code: worker.js (Worker), docgen_entry.py + .github/workflows/docgen.yml (heavy jobs: pdf/xlsx/docx/montage/run/analyze).
- Deploy: PUT script via Cloudflare API with bindings (KV BOT_STATE, Durable Object CHAT -> ChatDO, secrets). The ChatDO migration (v1, new_sqlite_classes) was already applied. Do not resend it.
- State: one Durable Object per chat (SQLite) with a FIFO turn lock. KV is only a fallback and for flags (cooldowns, health, site lists).
- Secrets as Worker secrets: GEMINI, GROQ (also used for whisper-large-v3 STT), OPENROUTER x2, CF_API_TOKEN, TAVILY, ZAI, NVIDIA, GH_PAT, WEBHOOK_SECRET, BRIDGE_TOKEN, BOT_TOKEN. Originals live in the vault, never in the repo.
- Admin routes need header `x-admin: <WEBHOOK_SECRET>` and a browser User-Agent: /dry/msg, /dry/voice?chat_id=N[&kind=photo&caption=..], /stt/probe, /tts/probe, /llm/probe, /setup/profile, /health/run.
- /llm/code: POST {exp, tok, messages}; tok = HMAC-SHA256(WEBHOOK_SECRET, "llmcode:"+exp), valid 15 minutes.
- Owner (chat 8941247698) is the only one with admin commands.
- Limits: Gemini TTS free tier is 10 requests per day (resets around 10:00 Cairo). Do not put a style instruction in front of the TTS text: it gets read aloud.
- Photo edit: Cloudflare flux-2-klein-9b with 4b fallback. /imagine: Pollinations first, then Cloudflare flux-1-schnell.
- Fake test chat ids look like 99000xxxx.
