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

## Mini App (إرث app) , handoff notes

- Client: `app/app.html`, embedded into `worker.js` by `python3 app/build.py` (run it after every edit, then `node --check worker.js`, then deploy). Never grep worker.js without `| cut -c1-200` (the APP_HTML line is huge).
- Auth: Telegram initData (`X-Init` header or `?x=`) verified in `appAuth`. Admin/QA: header `x-admin: <WEBHOOK_SECRET>` plus `?chat_id=`. Fake chat ids `99xxxxxxx` never dispatch GitHub jobs and are used for all iteration.
- Rule: when he works in the app nothing is sent to the Telegram chat. Files/images/results are stored as KV blobs (`blob:<chat>:<bid>`, 90 days, max 24 MB), served by `/app/file`, shown as cards. Telegram is a fallback only.
- Parallel conversations: per-conversation state is scoped by `env.__cid` (fields in `CONV_F`), stored in the Durable Object (`/sc/get`, `/sc/put`). Jobs: DO `/job/put|list|done`; the runner posts results to `/job/done` and uploads to `/job/file`. A running job flips to failed after 14 min.
- Voice call: `POST /app/voice` (raw audio, wav from the page) runs Groq whisper then a fast Groq chat model; the reply is spoken sentence by sentence through `POST /app/tts`, which calls Microsoft Edge neural voices from the Worker (`edgeTts`, token port of edge-tts DRM v2 in `edgeGec`). Voices: ar-EG-SalmaNeural (بنت), ar-EG-ShakirNeural (ولد, retried, falls back to ar-SA-HamedNeural). This is an unofficial endpoint: if it breaks, `/app/tts` falls back to Gemini TTS (10 req/day), then the device voice, then text. Voice choice is stored per user (`st.voice`, action `voice`).
- QA endpoints (admin only, fake chats): `/dry/msg`, `/qa/real` (real chat proof, delete after), `/qa/who`, `/qa/jobdone`, `/qa/edge` (TTS test).
- Privacy: the repo and GitHub Actions logs are public. Never log user content or put per-user tokens in the repo.
- Untested on a real phone: mic permission and audio playback inside Telegram's Android webview.

## Repo move (Nov 29)
The old GitHub account (stickerbot-instinct) was suspended. Code and the docgen runner now live in the user's own account: abdelrahmankhedr1998/erth-bot (public). Actions secrets were re-created (BOT_TOKEN, OPENROUTER_API_KEY, CF_API_TOKEN, CF_ACCOUNT_ID, TAVILY_API_KEY, GEMINI_API_KEY, STATE_PAT). The Worker's GH_PAT and the dispatch URL point to the new repo. The token lives in the vault entry "GitHub token (ERTH)".
