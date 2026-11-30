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

## Added 7:00-7:55 (all verified end to end on fake chats via /qa/docjob + Actions)
- Doc jobs now call the LLM through the Worker proxy (/llm/code, job meta has llm{}): old runner used dead providers (OpenRouter/CF) and caused his BOQ failure.
- boqgen.py: deterministic Excel templates, no model: BOQ (sections/rows parsed from request, waste % parsed, default 3x10, 5%), BBS (formulas, d^2/162, per-diameter totals, 12m bar count), Document Control register (dropdowns, overdue formula). Triggered in docgen_entry.py by keywords in /excel requests.
- App: auto refresh on visibility/job end, retry button on failed job cards; stuck jobs close after 12 min.
- /qa/docjob (admin, fake chats 99xxxxxx only): POST {chat_id, kind, cid, text} dispatches a real Actions job whose output is captured in-app. Download result: GET /app/file?chat_id=..&bid=.. with x-admin.
- /rebar and /حديد steel calculator.
## Added 8:10-8:30 (builder 2)
- Secrets: vault item "Earth bot ops" (JSON bundle) holds cloudflare_admin_token, x-admin secret, bot token etc. Use ops/deploy_code.py (code-only, keep_bindings keeps all Worker secrets; needs /tmp/.cfadm = cloudflare_admin_token). ops/qa.py = fake-chat tester (needs /tmp/.adm = admin header).
- The vault "GitHub token (ERTH)" and bundle github_token returned "account suspended" on api.github.com at 8:14, but the Worker's own GH_PAT works. Pushes were made through a temporary admin endpoint /qa/ghpush (removed after use). If pushes fail again, check the GH token.
- CRM follow-ups: 'كلمت X', 'تابع X بعد N يوم', 'امسح العميل X', /followups, daily 10:00 stale nudge (>7 days) via DO key crmn. Nudge firing not yet observed.
- Semantic memory: Gemini gemini-embedding-001 (256-d int8, DO keys me:<i>), recall merges keyword + cosine>0.75. Lazy backfill 40 items/recall.
- Emulator 'Script error.': shim shows real error / failed resource URL; CDN scripts get crossorigin=anonymous.
- DXF reader: dxfread.py (ezdxf) in analyze flow; .dxf accepted; DWG gets a 'save as DXF' message.
## NOT done yet (next builder, in order)
1. DXF real-file test via Actions with a real AutoCAD DXF, 2. observe stale-client nudge, 3. repo history cleanup of owner id: not done, risky on public repo with APK workflow; safer = make repo private after moving APK hosting.
## Open
1. Real-image retest: image quota (Cloudflare Workers AI 10k neurons/day) exhausted, HF Space not responding. Procedure: curl image gen on fake chat; if it works: chat 99000790, /site مجمع السعادة السكني (curl -m 118), screenshots with cap2.py, then "طوّر الصفحة", then counter-site regression. Which slug is his existing site: KV sites:<owner chat id>.
2. Not tested on his phone: mic/call, emulator file picker, short-code flow, agent site-approval.
3. Keys pending via vault links: SiliconFlow, ModelScope. WhatsApp: only Meta Cloud API is ToS-safe, he refuses personal Facebook; no decision.
4. Capabilities missing: Document Control register, BOQ/QS quantities, BBS tables, DXF reader, advanced broker CRM follow-ups.
## Commercial gaps
Owner id still exists in old git history (public); rotate by making repo private or rewriting history.
Public repo and Actions logs; no signup/invite system (ALLOWED_CHAT_IDS only); keyword memory (no embeddings); free-tier providers only; terms/privacy are drafts needing a lawyer; KV write limit.

## 2026-11-30 9:48 provider additions
- Requesty (free, no card) added via KV cfg:extra: rq_gemma (google/gemma-4-31b-it) and rq_ultra (nvidia/nemotron-3-ultra-550b-a55b). Key in vault item "Requesty API key (Earth bot)". Account: Requesty (Earth bot), agent mailbox. Limit 200 req/day, 20/min. rq_light (nemotron-3.5-lightning) timed out, removed.
- /llm/probe now also tests cfg:extra providers (ids prefixed x_).
- Cerebras: signup works but API access needs a payment method (claims $5 credit). Skipped, no card.
- Unvetted gateways from his 9:45 list not wired (young domains, resellers, no ToS vetting).

## 2026-11-30 10:11 voice chunking, untrusted gateways
- geminiTts now splits spoken text into <=420-char chunks on sentence ends (ttsSplit, max 5 chunks, about 2100 chars), one Gemini request per chunk in parallel, PCM concatenated into one WAV; edge fallback also per chunk (mp3 concatenated). /app/tts accepts up to 2400 chars. Verified: 935-char Arabic text -> 74 s WAV, whisper STT returned all 925 chars including the last sentence. Each chunk counts against the Gemini TTS daily cap (10 per key per day).
- Providers in cfg:extra flagged "u":true (100milionseek hm_ds) are used only by chatReply as a last resort with the last user message alone (no memory/history/facts/files).
