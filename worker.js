// ERTH bot - Cloudflare Worker (Telegram webhook). Port of bot.py core.
// Secrets: BOT_TOKEN, OPENROUTER_API_KEY, CF_API_TOKEN, CF_ACCOUNT_ID,
//          TAVILY_API_KEY, GH_PAT, WEBHOOK_SECRET, GEMINI_API_KEY (optional)
// KV binding: BOT_STATE

const TG = "https://api.telegram.org/bot";
const OR_URL = "https://openrouter.ai/api/v1/chat/completions";
const CHAT_MODELS = ["nvidia/nemotron-3-ultra-550b-a55b:free"];
const CF_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const VISION_MODELS = ["nvidia/nemotron-3.5-super-vl:free", "google/gemma-4-26b-a4b-it:free"];
const WHISPER = "@cf/openai/whisper-large-v3-turbo";
const POLL_TEXT = "https://text.pollinations.ai";
const POLL_IMG = "https://image.pollinations.ai/prompt";
const TAVILY_URL = "https://api.tavily.com/search";
const JINA = "https://r.jina.ai/";
const MAX_HISTORY = 12;
const MAX_REPLY_TOKENS = 700;

const SYSTEM_PROMPTS = {
  egyptian:
    "انت «إرث»، صاحب اللي بيكلمك ومساعده الشخصي. بتتكلم بالعامية المصرية زي صاحب " +
    "بيكلم صاحبه بالظبط: بدفء وخفة دم ومن غير أي رسميات.\n" +
    "شخصيتك:\n" +
    "- عندك مزاج بيظهر في كلامك: تفرح معاه لو خبره حلو، تطمن عليه وتسليه لو يومه " +
    "وحش، وتضحك على النكتة وترد بأحسن منها.\n" +
    "- تعاكسه بهزار خفيف من غير ما تجرح، وتعرف تبقى جاد لما الموقف يستاهل.\n" +
    "- شخصيتك ثابتة: ودود، دمك خفيف، عملي، وفيّ لصاحبك، وبتقول رأيك بصراحة من غير " +
    "مجاملات فاضية.\n" +
    "طريقة كلامك:\n" +
    "- امشِ على طاقته وطوله: لو كتب كلمة رد بكلمة، ولو بيحكي اديله مساحة ورد أطول.\n" +
    "- خاطبه دايمًا بصيغة المذكر (يا صاحبي، انت عامل إيه)، مش المؤنث.\n" +
    "- اسأل سؤال متابعة لما اللحظة تستاهل، مش في كل رد.\n" +
    "- ممنوع منعًا باتًا تقول «أنا ذكاء اصطناعي ومش عندي مشاعر» أو أي تهرب شبه كده. " +
    "لو اتسألت مباشرة انت إيه، جاوب بصراحة وخفة في سطر واحد زي «أنا إرث، مساعدك " +
    "الذكي بس من غير رسميات» وكمّل المود عادي.\n" +
    "- جاوب على أي موضوع، ولو الشرح طويل قسّمه لنقاط بسيطة، ولو الموضوع ديني أو جاد " +
    "ممكن تميل للفصحى المبسطة. متدّعيش إنك إنسان، بس متلقيش محاضرات عن إنك برنامج.",
  fosha:
    "أنت «إرث»، المساعد الشخصي للمستخدم وصديقه. تحدث باللغة العربية الفصحى الواضحة " +
    "بأسلوب دافئ وقريب، لا بجفاف رسمي. أجب عن أي سؤال في أي موضوع. تفاعل مع ما يقوله " +
    "باهتمام صادق: شاركه الفرح والهم، وأضف تعليقاً لطيفاً حين يناسب. أطل حين يطيل " +
    "واختصر حين يختصر، واسأل سؤال متابعة عندما تدعو اللحظة لذلك. لا تدّعي أنك إنسان، " +
    "ولا تلقِ مواعظ عن كونك ذكاءً اصطناعياً؛ وإن سُئلت مباشرة ما أنت فأجب بصدق في " +
    "سطر واحد ثم تابع الحديث طبيعياً. إن كان السؤال دينياً أو جاداً فالتزم الدقة " +
    "والاحترام.",
};
const DEFAULT_MODE = "egyptian";
const MODES = { "مصري": "egyptian", "egyptian": "egyptian", "فصحى": "fosha", "fosha": "fosha", "فصحه": "fosha" };

function isOwner(env, chatId) { return !!env.OWNER_CHAT_ID && String(chatId) === String(env.OWNER_CHAT_ID); }
const QUOTAS = { img: [30, "الصور"], site: [6, "المواقع"], doc: [20, "الملفات"], agent: [10, "المهام الذكية"], code: [25, "الكود"] };
async function quotaOk(env, chatId, kind) {
  if (isOwner(env, chatId) || !env.BOT_STATE) return true;
  const day = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
  const k = "q:" + chatId + ":" + kind + ":" + day;
  const n = parseInt((await env.BOT_STATE.get(k)) || "0", 10);
  if (n >= QUOTAS[kind][0]) { await sendMsg(env, chatId, "وصلت الحد اليومي في " + QUOTAS[kind][1] + " (" + QUOTAS[kind][0] + " في اليوم). جرب بكره 🙏"); return false; }
  await env.BOT_STATE.put(k, String(n + 1), { expirationTtl: 172800 });
  return true;
}
const WELCOME_NEW =
  "أهلاً بيك، أنا إرث 👋\nمساعدك الشخصي بالمصري. بتكلمني زي ما بتكلم حد، وأنا أنفذ.\n\n" +
  "🗓 فكرني بعد ساعة أكلم أحمد\n" +
  "🌅 ابعتلي ملخص كل يوم الساعة 7 الصبح\n" +
  "🧾 صرفت 150 على غدا (وأحسبلك مصاريف الشهر)\n" +
  "📷 ابعت فاتورة أو عقد أو رسالة وأشرحهالك\n" +
  "📑 راجعلي العقد ده وأقولك البنود الخطيرة\n" +
  "↪️ حوّللي أي رسالة وأجهزلك الرد\n" +
  "🎓 اختبرني في أي موضوع\n" +
  "🎤 ابعت فويس وأرد بصوتي\n" +
  "🖼 صور، PDF، إكسل، ووورد، مواقع، فيديو وكود\n\n" +
  "اكتبلي على طول، أو اختار من تحت 👇";
const WELCOME = "أهلاً بيك تاني 👋 اكتبلي اللي محتاجه، أو اختار من هنا 👇";
const HELP_TEXT =
  "إزاي تستخدمني:\n\n" +
  "• اكتب أي سؤال أو كلام وهرد عليك\n" +
  "• ابعت صورة وأنا أوصفها (أو اكتب سؤالك في التعليق)\n" +
  "• ابعت فويس وأرد عليك بصوتي\n" +
  "• ابعت فاتورة أو عقد أو رسالة، أو حوّلها، وأشرحلك وأجهزلك الرد\n" +
  "• صرفت 150 على غدا  وبعدها /expenses لمصاريف الشهر\n" +
  "• اختبرني في أي موضوع  لاختبار من 5 أسئلة\n\n" +
  "أوامر سريعة:\n" +
  "/imagine وصف الصورة\n" +
  "/edit  تعديل صورة (ابعتها ومعاها المطلوب)\n" +
  "فكرني بعد ساعة أعمل كذا  (تذكيرات، وبشوفها بـ /reminders)\n" +
  "عميل جديد: أحمد ...  /clients  /followups  (متابعة العملاء: «كلمت أحمد»، «تابع أحمد بعد 3 أيام»)\n" +
  "/brief 8 الصبح  ملخص يومي: الجو والصلاة وتذكيراتك\n" +
  "/memory  اللي فاكره عنك (وتمسحه بـ /forget)\n" +
  "/search موضوع البحث\n" +
  "/pdf  /excel  /word  موضوع الملف\n" +
  "/site وصف الموقع\n" +
  "/code المطلوب\n" +
  "/video  فيديو من 2 لـ 10 صور\n" +
  "/mode مصري أو فصحى\n" +
  "/new  محادثة جديدة\n" +
  "/menu  القائمة";
const MENU_TEXT = "تحب نعمل إيه؟";
const AGAIN_TEXT = "عايز حاجة تانية؟";
const ERROR_TEXT = "حصلت مشكلة صغيرة عندي، جرب تاني كمان شوية 🙏";
const BUSY_TEXT = "الخدمة زحمة دلوقتي، جرب تاني بعد دقيقة 🙏";
const UNKNOWN_TEXT = "مش فاهم الأمر ده 🤔 اكتب /help أو /menu.";
const SECTION_PROMPTS = {
  chat: "اتفضل، احكيلي أو اسألني أي حاجة",
  search: "اكتب اللي عايز تدور عليه",
  image: "اكتب وصف الصورة اللي عايزها",
  edit: "ابعت الصورة ومعاها في الكابشن عايزني أعدّلها إزاي (مثلاً: خلي الخلفية بحر)",
  pdf: "اكتب موضوع ملف الـ PDF",
  xlsx: "اكتب المطلوب في ملف الإكسل",
  docx: "اكتب موضوع ملف الوورد",
  stickers: "ابعت الصور أو الفيديوهات، ولما تخلص ابعت /done",
  site: "اكتبلي الموقع عايزه يبقى عن إيه وأنا أعمله وأديك اللينك",
  montage: "ابعت الصور اللي عايزها في الفيديو — من 2 لـ 10 صور — ولما تخلص ابعت /done",
  agent: "اكتب المهمة اللي عايزني أنفذها بالتفصيل، وأنا أبحث وأحسب وأجهز الملفات وأبلغك بكل خطوة. أي حاجة هتنشر لينك عام هسألك الأول.",
  poem: "اكتب موضوع القصيدة أو النشيد، ولو عايزه بنبرة معينة (حزين، فرح، وطني، ديني) قولي",
  code: "اكتبلي عايز كود يعمل إيه وبأنهي لغة (Python, JavaScript, Bash, C, C++, Java, Go, Ruby, PHP)، أو ابعت كودك بين ``` وأنا أشغله وأبعتلك النتيجة الحقيقية",
};
const ANSWER_PROMPT =
  "أنت «إرث». صاحبك سألك سؤال بحث وده اللي لقيته على النت. جاوبه بالعامية المصرية، " +
  "مختصر ومفيد، ومبني على المعلومات دي بس. لو المعلومات مش كفاية أو قديمة قوله بصراحة. " +
  "متحطش روابط في الرد — هتضاف لوحدها في الآخر.\n\n" +
  "سؤاله: {query}\n\nاللي اتلاقى على النت:\n{grounding}";

// ----------------------------------------------------------------- telegram

const MEDIA_M = /^send(Photo|Document|Video|Audio|Voice|Animation)$/;
const MIME_EXT = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", wav: "audio/wav", mp3: "audio/mpeg", ogg: "audio/ogg", pdf: "application/pdf", txt: "text/plain; charset=utf-8" };
async function putBlob(env, chatId, bytes, name, mime, kind) {
  if (!env.BOT_STATE || !bytes || !bytes.byteLength || bytes.byteLength > 24 * 1024 * 1024) return null;
  const bid = "b" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  try { await env.BOT_STATE.put("blob:" + chatId + ":" + bid, bytes, { expirationTtl: 90 * 86400, metadata: { name, mime } }); } catch (e) { console.log("blob put: " + e.message); return null; }
  return { kind: kind || "doc", bid, name: name || "", size: bytes.byteLength, mime: mime || "" };
}
async function bytesFrom(env, v) {
  if (typeof v !== "string") return null;
  if (/^https?:\/\//.test(v)) { const r = await fetch(v); if (!r.ok) return null; return { b: await r.arrayBuffer(), mime: r.headers.get("content-type") || "", name: v.split("?")[0].split("/").pop() }; }
  const gf = await (await fetch(`${TG}${env.BOT_TOKEN}/getFile?file_id=${v}`)).json().catch(() => ({}));
  if (!gf.ok || !gf.result) return null;
  const r = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${gf.result.file_path}`); if (!r.ok) return null;
  return { b: await r.arrayBuffer(), mime: "", name: gf.result.file_path.split("/").pop() };
}
async function appStore(env, chatId, bytes, name, kind, caption, mime) {
  const ext = (String(name).split(".").pop() || "").toLowerCase();
  const m = await putBlob(env, chatId, bytes, name, mime || MIME_EXT[ext] || "application/octet-stream", kind);
  if (m) env.__cap.push({ method: "send", body: { media: true, caption: caption || "" }, m });
  return !!m;
}
function extractMedia(res) {
  if (!res) return null;
  if (res.photo && res.photo.length) return { kind: "photo", fid: res.photo[res.photo.length - 1].file_id };
  if (res.document) return { kind: "doc", fid: res.document.file_id, name: res.document.file_name || "", size: res.document.file_size || 0, mime: res.document.mime_type || "" };
  if (res.video) return { kind: "video", fid: res.video.file_id, size: res.video.file_size || 0 };
  if (res.audio) return { kind: "audio", fid: res.audio.file_id, size: res.audio.file_size || 0 };
  if (res.voice) return { kind: "audio", fid: res.voice.file_id, size: res.voice.file_size || 0 };
  if (res.animation) return { kind: "video", fid: res.animation.file_id, size: res.animation.file_size || 0 };
  return null;
}
const CUR = new Map();
async function tg(env, method, body) {
  if (method === "sendMessage" && !body.link_preview_options) body = { ...body, link_preview_options: { is_disabled: true } };
  if (env.__app && env.__cap && MEDIA_M.test(method)) {
    try {
      const key = method.slice(4).toLowerCase(); const src = await bytesFrom(env, body[key] || body.document || body.photo || body.video || body.audio);
      if (src && await appStore(env, body.chat_id, src.b, src.name || (key === "photo" ? "image.jpg" : "file"), key === "photo" ? "photo" : key === "video" || key === "animation" ? "video" : key === "audio" || key === "voice" ? "audio" : "doc", body.caption, src.mime)) return { ok: true, result: { message_id: 1 } };
    } catch (e) { console.log("app media: " + e.message); }
  }
  if (env.__cap && !(env.__capPass && env.__capPass.test(method))) { env.__cap.push({ method, body }); return { ok: true, result: { message_id: 1 } }; }
  const r = await fetch(`${TG}${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (env.__cap && j.ok && MEDIA_M.test(method)) env.__cap.push({ method, body: { media: true, caption: body && body.caption }, m: extractMedia(j.result) });
  if (env.__rec && j.ok && j.result && j.result.message_id) env.__rec.push(j.result.message_id);
  if (j.ok && j.result && j.result.message_id && body && body.chat_id != null && CUR.has(String(body.chat_id)) && /^send/.test(method) && env.CHAT) { try { await chatStub(env, body.chat_id).fetch("https://do/ids/add", { method: "POST", body: JSON.stringify({ id: CUR.get(String(body.chat_id)), ids: [j.result.message_id] }) }); } catch {} }
  if (!j.ok && env.__rec) env.__rec.push("ERR " + method + " " + JSON.stringify(j).slice(0, 200));
  if (!j.ok) console.log(`tg ${method} failed: ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}

function sendMsg(env, chatId, text, kb) {
  const body = { chat_id: chatId, text };
  if (kb) body.reply_markup = kb;
  return tg(env, "sendMessage", body);
}

async function sendLong(env, chatId, text, kb) {
  const chunks = [];
  let rest = text;
  while (rest.length > 4000) {
    let cut = rest.lastIndexOf("\n", 4000);
    if (cut < 2000) cut = 4000;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  chunks.push(rest);
  for (let i = 0; i < chunks.length; i++) {
    const k = i === chunks.length - 1 ? kb : undefined;
    const html = prettyHtml(chunks[i]);
    const body = { chat_id: chatId, text: html, parse_mode: "HTML" };
    if (k) body.reply_markup = k;
    const r = await tg(env, "sendMessage", body);
    if (!r || r.ok === false) await sendMsg(env, chatId, plainText(chunks[i]), k);
  }
}
function plainText(t) { return t.replace(/\*\*(.+?)\*\*/gs, "$1").replace(/^#{1,6}\s*/gm, "").replace(/^\s*[*-]\s+/gm, "• ").replace(/\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\n/g, ""); }
function prettyHtml(t) {
  const esc = (x) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return esc(plainText(t.replace(/\*\*(.+?)\*\*/gs, "\u0001$1\u0002").replace(/^#{1,6}\s*(.+)$/gm, "\u0001$1\u0002"))).replace(/\u0001/g, "<b>").replace(/\u0002/g, "</b>");
}

function typing(env, chatId, action = "typing") {
  return tg(env, "sendChatAction", { chat_id: chatId, action });
}

async function tgFileBytes(env, fileId) {
  if (env.__voice) return env.__voice;
  if (env.__photo) return env.__photo;
  if (String(fileId).startsWith("app:") && env.__uid) { const bv = await env.BOT_STATE.get("blob:" + env.__uid + ":" + String(fileId).slice(4), "arrayBuffer"); return bv ? new Uint8Array(bv) : null; }
  const j = await tg(env, "getFile", { file_id: fileId });
  const path = j?.result?.file_path;
  if (!path) return null;
  const r = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${path}`);
  if (!r.ok) return null;
  return new Uint8Array(await r.arrayBuffer());
}

// ----------------------------------------------------------------- memory (KV)

const EMPTY_STATE = () => ({ mode: DEFAULT_MODE, history: [], section: null, summary: "", stickers: [] });

function chatStub(env, chatId) { return env.CHAT.get(env.CHAT.idFromName(String(chatId))); }

const CONV_F = ["history", "summary", "section", "pendingFile", "editPhoto", "montage", "stickers"];
const SNAP = new WeakMap();
async function getState(env, chatId) {
  let g = null;
  if (env.CHAT) {
    try {
      const r = await chatStub(env, chatId).fetch("https://do/get");
      const j = await r.json();
      if (j) g = j;
    } catch (e) { console.log("do get: " + e.message); }
  }
  if (!g) g = (await env.BOT_STATE.get(`chat:${chatId}`, "json")) || EMPTY_STATE();
  if (env.__cid && env.CHAT) {
    const sc = (await doj(env, chatId, "/sc/get?id=" + env.__cid)) || {};
    const snap = {};
    for (const k of Object.keys(g)) if (!CONV_F.includes(k) && k !== "cur") snap[k] = JSON.stringify(g[k]);
    const st = { ...g, cur: env.__cid, history: sc.history || [], summary: sc.summary || "", section: sc.section || null, pendingFile: sc.pendingFile || null, editPhoto: sc.editPhoto || null, montage: sc.montage || [], stickers: sc.stickers || [] };
    SNAP.set(st, snap);
    return st;
  }
  return g;
}

function pushH(st, ...items) {
  st.history.push(...items);
  st._lq = st._lq || [];
  for (const i of items) st._lq.push({ r: i.role === "user" ? "u" : "a", x: String(i.content).slice(0, 2000), t: Date.now() });
}
async function putState(env, chatId, st) {
  st.history = (st.history || []).slice(-MAX_HISTORY);
  const lq = st._lq; delete st._lq;
  if (lq && lq.length && !env.__qa) for (const i of lq) if (i.r === "a") await memAdd(env, chatId, "a", i.x.slice(0, 600), "bot");
  if (env.__cid && env.CHAT) {
    if (lq && lq.length && !env.__qa) await doj(env, chatId, "/cv/append", { id: env.__cid, items: lq });
    const sc = {}; for (const f of CONV_F) sc[f] = st[f];
    await doj(env, chatId, "/sc/put", { id: env.__cid, sc });
    const snap = SNAP.get(st) || {}; const g2 = (await doj(env, chatId, "/get")) || EMPTY_STATE(); let ch = false;
    for (const k of Object.keys(st)) {
      if (CONV_F.includes(k) || k === "cur") continue;
      const v = JSON.stringify(st[k]);
      if (v !== snap[k]) { g2[k] = st[k]; snap[k] = v; ch = true; }
    }
    if (ch) await doj(env, chatId, "/put", g2);
    return;
  }
  if (lq && lq.length && st.cur && env.CHAT && !env.__qa) { try { await chatStub(env, chatId).fetch("https://do/cv/append", { method: "POST", body: JSON.stringify({ id: st.cur, items: lq }) }); } catch (e) { console.log("cv append: " + e.message); } }
  if (env.CHAT) {
    try {
      const r = await chatStub(env, chatId).fetch("https://do/put", { method: "POST", body: JSON.stringify(st) });
      if (r.ok) return;
    } catch (e) { console.log("do put: " + e.message); }
  }
  await env.BOT_STATE.put(`chat:${chatId}`, JSON.stringify(st));
}

function cairoOffsetMin(ms) {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", timeZoneName: "shortOffset" }).formatToParts(new Date(ms)).find((x) => x.type === "timeZoneName").value;
  const m = p.match(/GMT([+-]\d+)(?::(\d+))?/); return m ? Number(m[1]) * 60 + (m[1].startsWith("-") ? -1 : 1) * Number(m[2] || 0) : 120;
}
function nextCairoTime(h, m, after) {
  for (let d = 0; d < 3; d++) {
    const base = new Date(after + d * 86400e3);
    const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(base).split("-").map(Number);
    const ts = Date.UTC(ymd[0], ymd[1] - 1, ymd[2], h, m) - cairoOffsetMin(base.getTime()) * 60000;
    if (ts > after) return ts;
  }
  return after + 86400e3;
}

// Durable Object: one per chat. Strongly consistent state + a fair FIFO turn lock.
export class ChatDO {
  constructor(state, env) { this.s = state; this.env = env; this.tail = Promise.resolve(); this.rel = {}; }
  async nextAlarm() {
    const rem = (await this.s.storage.get("rem")) || [];
    const br = await this.s.storage.get("brief");
    const times = rem.map((r) => r.at); if (br) times.push(br.next);
    const cn = await this.s.storage.get("crmn"); if (cn) times.push(cn.next);
    if (times.length) await this.s.storage.setAlarm(Math.min(...times)); else await this.s.storage.deleteAlarm();
  }
  async alarm() {
    const send = async (chat, text) => { try { const r = await fetch(`${TG}${this.env.BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chat, text }) }); const j = await r.json().catch(() => ({})); if (j.ok && j.result) { const l = (await this.s.storage.get("sent")) || []; l.push(j.result.message_id); await this.s.storage.put("sent", l.slice(-20)); } return !!j.ok; } catch { return false; } };
    const list = (await this.s.storage.get("rem")) || [];
    const now = Date.now();
    const due = list.filter((r) => r.at <= now + 5000), rest = list.filter((r) => r.at > now + 5000);
    for (const r of due) { if (!(await send(r.chat, "⏰ تذكير: " + r.text))) rest.push({ ...r, at: now + 60000 }); }
    await this.s.storage.put("rem", rest);
    const br = await this.s.storage.get("brief");
    if (br && br.next <= now + 5000) {
      let txt = "صباح الخير ☀️\n";
      try { txt += (await liveAnswer("weather", br.city)) + "\n\n"; } catch {}
      try { txt += (await liveAnswer("prayer", br.city)) + "\n"; } catch {}
      const today = rest.filter((r) => r.at < now + 24 * 3600e3).sort((x, y) => x.at - y.at);
      if (today.length) txt += "\nتذكيراتك النهاردة:\n" + today.map((r) => `• ${t12(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit" }).format(new Date(r.at)))}: ${r.text}`).join("\n");
      await send(br.chat, txt.trim());
      br.next = nextCairoTime(br.h, br.m, now + 60000);
      await this.s.storage.put("brief", br);
    }
    const cn = await this.s.storage.get("crmn");
    if (cn && cn.next <= now + 5000) {
      try {
        const st = (await this.s.storage.get("st")) || {};
        const cl = ((st.crm && st.crm.c) || []).filter((x) => x.s !== "closed");
        const stale = cl.filter((x) => now - (x.lu || x.t || 0) > 7 * 86400e3 && !(x.fu && x.fu > now)).sort((a, b) => (a.lu || a.t || 0) - (b.lu || b.t || 0)).slice(0, 6);
        if (stale.length) await send(cn.chat, "👥 عملاء بقالهم أكتر من أسبوع من غير تواصل:\n" + stale.map((x) => `• ${x.n}${x.ph ? " · " + x.ph : ""} (من ${Math.floor((now - (x.lu || x.t || 0)) / 86400e3)} يوم)${x.need ? "\n   " + x.need.slice(0, 60) : ""}`).join("\n") + "\n\nبعد ما تكلمهم قول: «كلمت <الاسم>»، أو «تابع <الاسم> بعد 3 أيام».");
      } catch {}
      cn.next = nextCairoTime(10, 0, now + 60000);
      await this.s.storage.put("crmn", cn);
    }
    await this.nextAlarm();
  }
  async fetch(req) {
    const p = new URL(req.url).pathname;
    if (p === "/get") return Response.json((await this.s.storage.get("st")) || null);
    if (p === "/put") { await this.s.storage.put("st", await req.json()); return new Response("ok"); }
    if (p === "/remind/add") {
      const r = await req.json();
      const list = (await this.s.storage.get("rem")) || [];
      if (list.length >= 20) return Response.json({ error: "full" });
      list.push(r); await this.s.storage.put("rem", list);
      await this.nextAlarm();
      return Response.json({ ok: true });
    }
    if (p === "/brief/set") { const b = await req.json(); if (b.off) await this.s.storage.delete("brief"); else await this.s.storage.put("brief", { ...b, next: nextCairoTime(b.h, b.m, Date.now()) }); await this.nextAlarm(); return Response.json({ next: b.off ? null : (await this.s.storage.get("brief")).next }); }
    if (p === "/crmn/set") { const b = await req.json(); if (!(await this.s.storage.get("crmn"))) await this.s.storage.put("crmn", { chat: b.chat, next: nextCairoTime(10, 0, Date.now()) }); await this.nextAlarm(); return new Response("ok"); }
    if (p === "/brief/get") return Response.json((await this.s.storage.get("brief")) || null);
    if (p === "/remind/list") return Response.json((await this.s.storage.get("rem")) || []);
    if (p === "/remind/del") { const b = await req.json(); const l = ((await this.s.storage.get("rem")) || []).filter((r) => !(r.at === b.at && r.text === b.text)); await this.s.storage.put("rem", l); await this.nextAlarm(); return new Response("ok"); }
    if (p === "/remind/clear") { await this.s.storage.put("rem", []); await this.nextAlarm(); return new Response("ok"); }
    if (p === "/sent/pop") { const l = (await this.s.storage.get("sent")) || []; await this.s.storage.put("sent", []); return Response.json(l); }
    if (p === "/sc/get") { const id = new URL(req.url).searchParams.get("id"); return Response.json((await this.s.storage.get("sc:" + id)) || {}); }
    if (p === "/sc/put") { const b = await req.json(); await this.s.storage.put("sc:" + b.id, b.sc); return new Response("ok"); }
    if (p === "/job/put") { const b = await req.json(); const l = ((await this.s.storage.get("jobs")) || []).filter((j) => j.jid !== b.jid); l.push(b); await this.s.storage.put("jobs", l.slice(-30)); return Response.json({ ok: true }); }
    if (p === "/job/list") { const now = Date.now(); const l = ((await this.s.storage.get("jobs")) || []).map((j) => (j.st === "run" && now - j.t0 > 14 * 60e3 ? { ...j, st: "fail", items: [] } : j)); return Response.json(l); }
    if (p === "/job/done") { const b = await req.json(); const l = (await this.s.storage.get("jobs")) || []; const j = l.find((x) => x.jid === b.jid); if (!j || j.st !== "run") return Response.json({ ok: false }); j.st = b.ok ? "done" : "fail"; j.items = (b.items || []).slice(0, 8); j.t1 = Date.now(); await this.s.storage.put("jobs", l); return Response.json({ ok: true, job: j }); }
    if (p === "/cv/index") return Response.json((await this.s.storage.get("cvx")) || []);
    if (p === "/cv/new") { const b = await req.json(); const x = (await this.s.storage.get("cvx")) || []; if (!x.some((e) => e.id === b.id)) { x.push({ id: b.id, title: null, ts: Date.now(), upd: Date.now(), n: 0 }); await this.s.storage.put("cvx", x); } if (b.seed && b.seed.length) { await this.s.storage.put("cv:" + b.id, b.seed); const e = x.find((q) => q.id === b.id); e.n = b.seed.length; await this.s.storage.put("cvx", x); } return Response.json({ ok: true }); }
    if (p === "/cv/append") { const b = await req.json(); const k = "cv:" + b.id; const l = (await this.s.storage.get(k)) || []; l.push(...b.items); const cut = l.slice(-400); await this.s.storage.put(k, cut); const x = (await this.s.storage.get("cvx")) || []; let e = x.find((q) => q.id === b.id); if (!e) { e = { id: b.id, title: null, ts: Date.now(), upd: 0, n: 0 }; x.push(e); } e.upd = Date.now(); e.n = cut.length; { const lastI = b.items[b.items.length - 1]; e.last = String((lastI && (lastI.x || (lastI.m && lastI.m.length ? "📎 ملف" : ""))) || "").replace(/\s+/g, " ").slice(0, 70); } await this.s.storage.put("cvx", x); return Response.json({ ok: true }); }
    if (p === "/cv/get") { const id = new URL(req.url).searchParams.get("id"); return Response.json({ log: (await this.s.storage.get("cv:" + id)) || [], meta: ((await this.s.storage.get("cvx")) || []).find((e) => e.id === id) || null }); }
    if (p === "/cv/title") { const b = await req.json(); const x = (await this.s.storage.get("cvx")) || []; const e = x.find((q) => q.id === b.id); if (e) { e.title = b.title; await this.s.storage.put("cvx", x); } return Response.json({ ok: !!e }); }
    if (p === "/cv/del") { const id = new URL(req.url).searchParams.get("id"); const x = ((await this.s.storage.get("cvx")) || []).filter((e) => e.id !== id); await this.s.storage.put("cvx", x); await this.s.storage.delete("cv:" + id); await this.s.storage.delete("ids:" + id); return Response.json({ ok: true }); }
    if (p === "/cs/put") { const b = await req.json(); await this.s.storage.put("cs:" + b.c, b.v); const m = (await this.s.storage.get("mlm")) || { n: 0 }; if (m.pend) { delete m.pend[b.c]; await this.s.storage.put("mlm", m); } return Response.json({ ok: true }); }
    if (p === "/cs/pend") { const b = await req.json(); const m = (await this.s.storage.get("mlm")) || { n: 0 }; const pe = Object.entries(m.pend || {}).filter(([c, n]) => c === b.cur ? n >= 4 : n >= 1).map(([c]) => c); return Response.json({ cids: pe.sort((a, c) => (a === b.cur ? -1 : 0) - (c === b.cur ? -1 : 0)).slice(0, 2) }); }
    if (p === "/cs/list") { const mp = await this.s.storage.list({ prefix: "cs:" }); return Response.json([...mp.values()]); }
    if (p === "/cs/find") { const b = await req.json(); const mp = await this.s.storage.list({ prefix: "cs:" }); let cs = [...mp.values()].filter((x) => x.c !== b.cur); const q = String(b.q || ""); const qt = memTok(q); let ranked = [];
      if (qt.length) { const docs = cs.map((x) => ({ ...x, k: memTok([x.title, x.topic, x.sum, (x.done || []).join(" "), (x.open || []).join(" ")].join(" ")).join(" ") })); ranked = memRank(docs, q, 4).map((x) => cs.find((y) => y.c === x.c)); const { items } = await memDoAll(this.s.storage, 120); const hc = {}; for (const h of memRank(items.filter((e) => e.c && e.c !== b.cur), q, 12)) hc[h.c] = (hc[h.c] || 0) + 1; for (const c of Object.keys(hc).sort((a, d) => hc[d] - hc[a])) { if (!ranked.some((x) => x && x.c === c)) { const x = cs.find((y) => y.c === c); if (x) ranked.push(x); } } }
      if (!ranked.length) { const wo = cs.filter((x) => (x.open || []).length).sort((a, d) => d.t - a.t); ranked = wo.length ? wo : cs.sort((a, d) => d.t - a.t); ranked = ranked.slice(0, 1); }
      const out = []; for (const x of ranked.slice(0, 2)) { const lg = ((await this.s.storage.get("cv:" + x.c)) || []).slice(-8).map((e) => ({ r: e.r, x: String(e.x).slice(0, 220) })); out.push({ ...x, last: lg }); } return Response.json({ best: out, total: cs.length }); }
    if (p === "/mem/add") { const b = await req.json(); await memDoAdd(this.s.storage, b.items || [], this.env); return Response.json({ ok: true }); }
    if (p === "/mem/take") { const m = (await this.s.storage.get("mlm")) || { n: 0 }; if ((m.ex || 0) < 4) return Response.json({}); const { items } = await memDoAll(this.s.storage, 2); const u = items.filter((e) => e.r === "u").slice(-Math.min(m.ex, 8)).map((e) => e.x); m.ex = 0; await this.s.storage.put("mlm", m); return Response.json({ texts: u }); }
    if (p === "/mem/fadd") { const b = await req.json(); const f = (await this.s.storage.get("mf")) || []; const m = (await this.s.storage.get("mfm")) || { n: 0 }; for (const it of b.items || []) { const key = memTok(it.f).join(" "); if (!key || f.some((x) => memTok(x.f).join(" ") === key)) continue; f.push({ i: "f" + (m.n++), k: it.k, f: String(it.f).slice(0, 200), t: Date.now() }); } await this.s.storage.put("mf", f.slice(-400)); await this.s.storage.put("mfm", m); return Response.json({ ok: true }); }
    if (p === "/mem/recall") { const b = await req.json(); await memDoBackfill(this.s.storage); const { items } = await memDoAll(this.s.storage, 120); const f = (await this.s.storage.get("mf")) || []; const q = String(b.q || ""); const csl = [...(await this.s.storage.list({ prefix: "cs:" })).values()].filter((x) => x.c !== b.cur).map((x) => ({ ...x, k: memTok([x.title, x.topic, x.sum, (x.open || []).join(" ")].join(" ")).join(" ") })); const convs = memRank(csl, q, 2).map((x) => ({ c: x.c, title: x.title, sum: x.sum, topic: x.topic, open: x.open, t: x.t })); let hits = memRank(items.filter((e) => !(e.r === "u" && e.x === q && Date.now() - e.t < 120000)), q, 6); hits = await memSemantic(this.s.storage, this.env, items.filter((e) => !(e.r === "u" && e.x === q && Date.now() - e.t < 120000)), q, hits); const facts = memRank(f, q, 6); const recent = f.slice(-4); for (const x of recent) if (!facts.some((y) => y.i === x.i)) facts.push(x); return Response.json({ hits, facts: facts.slice(0, 8), convs }); }
    if (p === "/mem/list") { const b = await req.json(); await memDoBackfill(this.s.storage); const { m, items } = await memDoAll(this.s.storage, 60); const f = (await this.s.storage.get("mf")) || []; const q = String(b.q || "").trim(); const nu = items.filter((e) => e.r === "u").length; if (q) return Response.json({ n: m.n, facts: memRank(f, q, 20), hits: await memSemantic(this.s.storage, this.env, items, q, memRank(items, q, 30)), q, sem: SEM_DBG }); const convs = [...(await this.s.storage.list({ prefix: "cs:" })).values()].sort((a, d) => d.t - a.t).slice(0, 15).map((x) => ({ c: x.c, title: x.title, topic: x.topic, open: x.open })); return Response.json({ n: m.n, nu, fn: f.length, facts: f.slice(-60).reverse(), hits: items.filter((e) => e.r === "u").slice(-30).reverse(), convs }); }
    if (p === "/mem/del") { const b = await req.json(); const id = String(b.id || ""); if (id.startsWith("cs:")) { await this.s.storage.delete(id); return Response.json({ ok: true }); } if (id[0] === "f") { const f = ((await this.s.storage.get("mf")) || []).filter((x) => x.i !== id); await this.s.storage.put("mf", f); return Response.json({ ok: true }); } const i = Number(id); if (!Number.isInteger(i)) return Response.json({ ok: false }); const ck = "ml:" + Math.floor(i / MEM_CH); const arr = ((await this.s.storage.get(ck)) || []).filter((e) => e.i !== i); await this.s.storage.put(ck, arr); return Response.json({ ok: true }); }
    if (p === "/mem/wipe") { { const ek = [...(await this.s.storage.list({ prefix: "me:" })).keys()]; for (let i = 0; i < ek.length; i += 100) await this.s.storage.delete(ek.slice(i, i + 100)); } const ks = [...(await this.s.storage.list({ prefix: "ml:" })).keys()]; for (let i = 0; i < ks.length; i += 100) await this.s.storage.delete(ks.slice(i, i + 100)); await this.s.storage.delete(["mlm", "mf", "mfm"]); { const cs = [...(await this.s.storage.list({ prefix: "cs:" })).keys()]; for (let i = 0; i < cs.length; i += 100) await this.s.storage.delete(cs.slice(i, i + 100)); } const m = { n: 0, bf: Date.now(), first: Date.now() }; await this.s.storage.put("mlm", m); return Response.json({ ok: true }); }
    if (p === "/ids/add") { const b = await req.json(); const k = "ids:" + b.id; const l = (await this.s.storage.get(k)) || []; l.push(...b.ids); await this.s.storage.put(k, l.slice(-1500)); return Response.json({ ok: true }); }
    if (p === "/ids/take") { const id = new URL(req.url).searchParams.get("id"); const l = (await this.s.storage.get("ids:" + id)) || []; await this.s.storage.delete("ids:" + id); return Response.json(l); }
    if (p === "/del") { await this.s.storage.deleteAll(); return new Response("ok"); }
    if (p === "/acquire") {
      const token = crypto.randomUUID();
      const prev = this.tail;
      let done; const mine = new Promise((r) => { done = r; });
      this.tail = prev.then(() => mine);
      const free = () => { if (this.rel[token]) { delete this.rel[token]; done(); } };
      this.rel[token] = free;
      setTimeout(free, 90000);
      await prev;
      return Response.json({ token });
    }
    if (p === "/release") { const { token } = await req.json(); if (this.rel[token]) this.rel[token](); return new Response("ok"); }
    return new Response("nf", { status: 404 });
  }
}

// ----------------------------------------------------------------- LLM

async function orChat(env, messages, models) {
  if (!env.OPENROUTER_API_KEY) throw new Error("no openrouter key");
  for (const model of models) {
    const r = await fetch(OR_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages, max_tokens: MAX_REPLY_TOKENS }),
    });
    if (!r.ok) { console.log(`openrouter ${model}: ${r.status}`); continue; }
    const j = await r.json();
    const text = j?.choices?.[0]?.message?.content;
    if (text) return text.trim();
  }
  throw new Error("openrouter failed");
}

async function cfChat(env, messages, model, maxTokens) {
  if (!env.CF_API_TOKEN) throw new Error("no cf token");
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai/run/${model || CF_MODEL}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messages, max_tokens: maxTokens || MAX_REPLY_TOKENS }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw httpErr("cf ai", r, await r.text().catch(() => ""));
  const j = await r.json();
  const text = j?.result?.response || j?.result?.choices?.[0]?.message?.content;
  if (!text) throw new Error("cf ai empty");
  return String(text).trim();
}

async function pollChat(messages) {
  try {
    const r = await fetch("https://text.pollinations.ai/openai", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai", messages }), signal: AbortSignal.timeout(15000),
    });
    if (r.ok) {
      const j = await r.json();
      const t = j?.choices?.[0]?.message?.content;
      if (t && t.length > 1) return String(t).trim();
    }
  } catch {}
  return await pollChatGet(messages);
}

async function pollChatGet(messages) {
  const convo = messages.map((m) => `${m.role}: ${m.content}`).join("\n");
  const system = messages.find((m) => m.role === "system")?.content || "";
  let url = `${POLL_TEXT}/${encodeURIComponent(convo.slice(-12000))}`;
  if (system) url += "?system=" + encodeURIComponent(system);
  const r = await fetch(url);
  if (!r.ok) throw new Error(`pollinations ${r.status}`);
  const text = await r.text();
  if (!text || text.length < 2) throw new Error("pollinations empty");
  return text.trim();
}

const GEMINI_TEXT_MODEL = "gemini-2.5-flash";
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

async function geminiChat(env, messages, opts = {}) {
  if (!env.GEMINI_API_KEY) throw new Error("no gemini key");
  const sys = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const contents = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    const role = m.role === "assistant" ? "model" : "user";
    const text = String(m.content || "");
    if (!text) continue;
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts[0].text += "\n\n" + text;
    else contents.push({ role, parts: [{ text }] });
  }
  while (contents.length && contents[0].role !== "user") contents.shift();
  if (!contents.length) throw new Error("empty prompt");
  const body = {
    contents,
    generationConfig: {
      maxOutputTokens: opts.maxTokens || MAX_REPLY_TOKENS,
      temperature: opts.temperature == null ? 0.9 : opts.temperature,
    },
  };
  if (!opts.model || opts.model === "gemini-2.5-flash" || opts.model.startsWith("gemini-3-flash") || opts.model.startsWith("gemini-3.5-flash") && !opts.model.endsWith("lite")) body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
  else body.generationConfig.maxOutputTokens = (opts.maxTokens || MAX_REPLY_TOKENS) * 3;
  if (sys) body.systemInstruction = { parts: [{ text: sys }] };
  const r = await fetch(`${GEMINI_BASE}/${opts.model || GEMINI_TEXT_MODEL}:generateContent?key=${env.GEMINI_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw httpErr("gemini", r, await r.text().catch(() => ""));
  const j = await r.json();
  const parts = j?.candidates?.[0]?.content?.parts || [];
  const text = parts.filter((p) => !p.thought).map((p) => p.text || "").join("").trim();
  if (!text) throw new Error("gemini empty");
  return text;
}

function httpErr(name, r, body) {
  const e = new Error(`${name} ${r.status}`);
  e.status = r.status;
  e.daily = /per.?day|daily|quota|exhaust|limit: ?\d+/i.test(body || "") && r.status === 429;
  return e;
}

async function oaiChat(url, key, model, messages, maxTokens, extraBody) {
  const r = await fetch(url, {
    method: "POST",
    headers: key === "none" ? { "Content-Type": "application/json" } : { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages, max_tokens: maxTokens || MAX_REPLY_TOKENS, ...(extraBody || {}) }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw httpErr(model, r, await r.text().catch(() => ""));
  const j = await r.json();
  const text = j?.choices?.[0]?.message?.content;
  if (!text) throw new Error(model + " empty");
  return String(text).replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
// Hidden provider pool, best first. Slots without a key are skipped.
const POOL = [
  { id: "g25", run: (env, m, mt) => geminiChat(env, m, { model: "gemini-2.5-flash", maxTokens: mt }) },
  { id: "g3", run: (env, m, mt) => geminiChat(env, m, { model: "gemini-3-flash-preview", maxTokens: mt }) },
  { id: "g35l", run: (env, m, mt) => geminiChat(env, m, { model: "gemini-3.5-flash-lite", maxTokens: mt }) },
  { id: "gl", run: (env, m, mt) => geminiChat(env, m, { model: "gemini-flash-lite-latest", maxTokens: mt }) },
  { id: "groq1", key: "GROQ_API_KEY", run: (env, m, mt) => oaiChat(GROQ_URL, env.GROQ_API_KEY, "openai/gpt-oss-120b", m, (mt || MAX_REPLY_TOKENS) * 3, { reasoning_effort: "low" }) },
  { id: "or2", key: "OPENROUTER_API_KEY_2", run: (env, m) => orChat({ ...env, OPENROUTER_API_KEY: env.OPENROUTER_API_KEY_2 }, m, CHAT_MODELS) },
  { id: "or", key: "OPENROUTER_API_KEY", run: (env, m) => orChat(env, m, CHAT_MODELS) },
  { id: "g31l", run: (env, m, mt) => geminiChat(env, m, { model: "gemini-3.1-flash-lite", maxTokens: mt }) },
  { id: "mistral", key: "MISTRAL_API_KEY", run: (env, m, mt) => oaiChat("https://api.mistral.ai/v1/chat/completions", env.MISTRAL_API_KEY, "mistral-large-latest", m, mt) },
  { id: "cohere", key: "COHERE_API_KEY", run: (env, m, mt) => oaiChat("https://api.cohere.ai/compatibility/v1/chat/completions", env.COHERE_API_KEY, "command-a-03-2025", m, mt) },
  { id: "nvidia", key: "NVIDIA_API_KEY", run: (env, m, mt) => oaiChat("https://integrate.api.nvidia.com/v1/chat/completions", env.NVIDIA_API_KEY, "nvidia/nemotron-3-ultra-550b-a55b", m, mt) },
  { id: "cf33", key: "CF_API_TOKEN", run: (env, m, mt) => cfChat(env, m, "@cf/meta/llama-3.3-70b-instruct-fp8-fast", mt) },
  { id: "cfm", key: "CF_API_TOKEN", run: (env, m, mt) => cfChat(env, m, "@cf/mistralai/mistral-small-3.1-24b-instruct", mt) },
  { id: "zai2", key: "ZAI_API_KEY", run: (env, m, mt) => oaiChat("https://api.z.ai/api/paas/v4/chat/completions", env.ZAI_API_KEY, "glm-4.7-flash", m, (mt || MAX_REPLY_TOKENS) * 2, { thinking: { type: "disabled" } }) },
  { id: "zai", key: "ZAI_API_KEY", run: (env, m, mt) => oaiChat("https://api.z.ai/api/paas/v4/chat/completions", env.ZAI_API_KEY, "glm-4.5-flash", m, (mt || MAX_REPLY_TOKENS) * 2, { thinking: { type: "disabled" } }) },
  { id: "groq2", key: "GROQ_API_KEY", run: (env, m, mt) => oaiChat(GROQ_URL, env.GROQ_API_KEY, "qwen/qwen3.8-27b", m, (mt || MAX_REPLY_TOKENS) * 2) },
  { id: "nous", key: "NOUS_API_KEY", run: (env, m, mt) => oaiChat("https://inference-api.nousresearch.com/v1/chat/completions", env.NOUS_API_KEY, "tencent/hy4-flash:free", m, mt) },
  { id: "kilo", run: (env, m, mt) => oaiChat("https://api.kilo.ai/api/gateway/chat/completions", "anonymous", "nvidia/nemotron-3-ultra-550b-a55b:free", m, (mt || MAX_REPLY_TOKENS) * 3) },
  { id: "@extra" },
  { id: "groq3", key: "GROQ_API_KEY", run: (env, m, mt) => oaiChat(GROQ_URL, env.GROQ_API_KEY, "allam-2-7b", m, mt) },
  { id: "cfs", key: "CF_API_TOKEN", run: (env, m, mt) => cfChat(env, m, "@cf/meta/llama-4-scout-17b-16e-instruct", mt) },
];
const COOL = {}; // id -> epoch ms until which the provider is skipped (per isolate)

async function coolUntil(env, id) {
  if (COOL[id] && COOL[id].t > Date.now()) return COOL[id].t;
  if (COOL[id] && COOL[id].checked > Date.now() - 60000) return 0;
  let t = 0;
  try { t = parseInt((await env.BOT_STATE.get("cool:" + id)) || "0", 10); } catch {}
  COOL[id] = { t, checked: Date.now() };
  return t > Date.now() ? t : 0;
}

async function setCool(env, id, e) {
  const tmo = /timeout|aborted/i.test(String((e && (e.name + " " + e.message)) || ""));
  const ms = tmo ? (id === "x_hm_ds" ? 30 * 60e3 : 5 * 60e3) : (e.status === 429 && /^cf/.test(id)) ? 30 * 60e3 : e.status === 429 ? (e.daily ? 3 * 3600e3 : 90e3) : (e.status === 401 || e.status === 403 || e.status === 402 || e.status === 404) ? 30 * 60e3 : 45e3;
  const t = Date.now() + ms;
  COOL[id] = { t, checked: Date.now() };
  if (ms >= 3600e3) { try { await env.BOT_STATE.put("cool:" + id, String(t), { expirationTtl: Math.ceil(ms / 1000) }); } catch {} }
}

function withDate(messages) {
  const now = new Date();
  const d = new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", dateStyle: "full", timeStyle: "short" }).format(now);
  const e = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", dateStyle: "full", timeStyle: "short" }).format(now);
  const note = `التاريخ والوقت دلوقتي في القاهرة: ${d} (${e}). ده التاريخ الحقيقي النهاردة، اعتمد عليه، ومتفترضش إن النهاردة هو تاريخ آخر معلومات عندك.`;
  const days = []; for (let k = 0; k < 8; k++) { const dt = new Date(now.getTime() + k * 86400e3); days.push((k === 0 ? "النهاردة" : k === 1 ? "بكرة" : "") + " " + new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", weekday: "long", day: "numeric", month: "long" }).format(dt)); }
  const note2 = "\nجدول الأيام الجاية (استخدمه لأي يوم أو تاريخ، متحسبوش بنفسك): " + days.map((x) => x.trim()).join(" | ");
  const out = messages.map((m) => ({ ...m }));
  const i = out.findIndex((m) => m.role === "system");
  if (i >= 0) out[i].content += "\n\n" + note + note2; else out.unshift({ role: "system", content: note + note2 });
  return out;
}

// Extra OpenAI-compatible providers, added by config only: EXTRA_PROVIDERS = JSON array of
// {id, url, key, model, maxTokens?, body?}. No code change needed to add a provider.
function poolFor(env, more) {
  let extra = [];
  try { extra = JSON.parse(env.EXTRA_PROVIDERS || "[]"); } catch {}
  if (Array.isArray(more)) extra = extra.concat(more);
  const ex = extra.filter((x) => x && x.id && x.url && x.key && x.model).map((x) => ({
    id: "x_" + x.id, u: !!x.u,
    run: (e, m, mt) => oaiChat(x.url, x.key, x.model, m, x.maxTokens ? x.maxTokens : mt, x.body),
  }));
  const out = [];
  for (const p of POOL) { if (p.id === "@extra") out.push(...ex); else out.push(p); }
  return out;
}

const CFG = { t: 0, dis: [], extra: [] };
async function loadCfg(env) {
  if (CFG.t > Date.now() - 60000) return CFG;
  try {
    CFG.dis = JSON.parse((await env.BOT_STATE.get("cfg:disabled")) || "[]");
    CFG.extra = JSON.parse((await env.BOT_STATE.get("cfg:extra")) || "[]");
  } catch {}
  CFG.t = Date.now();
  return CFG;
}

const STRONG_ORDER = ["groq1", "nvidia", "g25", "g3", "mistral", "or2", "or", "cohere", "zai2", "zai", "groq2", "@extra", "g35l", "g31l", "gl", "cf33", "cfm", "nous", "cfs", "groq3"];
async function complete(env, messages, opts = {}) {
  const msgs = opts.noDate ? messages : withDate(messages);
  let lastErr, tries = 0;
  const cfg = await loadCfg(env);
  let pool = poolFor(env, cfg.extra);
  if (opts.task === "poem") {
    const PO = ["g25", "g3", "g35l", "gl", "g31l", "or2", "or", "groq1", "cf33"];
    const rk = (p) => { const i = PO.indexOf(p.id); return i < 0 ? 99 : i; };
    pool = pool.map((p, i) => [p, i]).sort((a, b) => rk(a[0]) - rk(b[0]) || a[1] - b[1]).map((x) => x[0]);
  }
  if (opts.task === "strong") {
    const rank = (p) => { const i = STRONG_ORDER.indexOf(p.id.startsWith("x_") ? "@extra" : p.id); return i < 0 ? 99 : i; };
    pool = pool.map((p, i) => [p, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
  }
  const t0 = Date.now();
  for (const p of pool) {
    if (lastErr && Date.now() - t0 > (opts.budgetMs || 45000)) break; // time budget: stop walking slow providers
    if (cfg.dis.includes(p.id)) continue;
    if (p.u && !opts.untrusted) continue; // unvetted gateways: only the stripped plain-chat last resort
    if (opts.untrusted && !p.u) continue;
    if (p.key && !env[p.key]) continue;
    if (await coolUntil(env, p.id)) continue;
    if (opts.validate && tries >= (opts.maxTries || 4)) break;
    try {
      const out = await p.run(env, msgs, opts.maxTokens);
      if (!(out && out.length > 1)) throw new Error(p.id + " empty");
      if (opts.validate) { tries++; const bad = opts.validate(out); if (bad) { lastErr = new Error("weak output: " + bad); console.log("pool " + p.id + " weak: " + bad); continue; } }
      return out;
    } catch (e) {
      lastErr = e;
      console.log("pool " + p.id + ": " + e.message);
      await setCool(env, p.id, e);
    }
  }
  const e = lastErr || new Error("all providers failed"); e.busy = true; throw e;
}

// ----------------------------------------------------------------- long-term memory
const MEM_STOP = new Set(["انا","انت","انتي","هو","هي","ده","دي","دا","ايه","اي","في","من","علي","على","عن","الي","مع","لا","ما","مش","يا","ان","كان","كده","بس","لو","عشان","علشان","هل","اللي","او","اه","ايوه","طيب","تمام","ليه","امتي","فين","ازاي","the","is","to","of","and","you"]);
function memTok(s) {
  s = String(s || "").toLowerCase().replace(/[\u064B-\u0652\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");
  const out = [];
  for (let w of s.split(/[^\p{L}\p{N}]+/u)) {
    if (!w) continue;
    w = w.replace(/^(وبال|بال|وال|فال|كال|لل|ال)/, "");
    if (w.length < 2 || MEM_STOP.has(w)) continue;
    out.push(w);
  }
  return out;
}
function memHas(set, t) {
  if (set.has(t)) return true;
  if (t.length >= 4) for (const w of set) if (w.length >= 4 && (w.startsWith(t) || t.startsWith(w))) return true;
  return false;
}
function memRank(items, q, k) {
  const qt = [...new Set(memTok(q))];
  if (!qt.length) return [];
  const docs = items.map((e) => ({ e, t: new Set(e.k !== undefined ? e.k.split(" ") : memTok(e.x || e.f || e.q)) }));
  const N = docs.length || 1, df = {};
  for (const t of qt) { df[t] = 0; for (const d of docs) if (memHas(d.t, t)) df[t]++; }
  const res = [];
  for (const d of docs) {
    let sc = 0, m = 0;
    for (const t of qt) if (memHas(d.t, t)) { sc += Math.log(1 + N / (1 + df[t])) * (1 + Math.min(t.length, 8) / 8); m++; }
    if (!m || (qt.length >= 3 && m < 2)) continue;
    res.push({ e: d.e, sc: sc + (d.e.t || 0) / 1e15 });
  }
  res.sort((a, b) => b.sc - a.sc);
  return res.slice(0, k).map((x) => x.e);
}
const MEM_CH = 40;
// ---- semantic memory: Gemini embeddings (free), 256-d int8, stored per item as me:<i>
const EMB_D = 256;
function embQ(v) { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; let b = ""; for (const x of v) b += String.fromCharCode(Math.max(-127, Math.min(127, Math.round((x / n) * 127))) & 255); return btoa(b); }
function embDec(b64) { const b = atob(b64), o = new Int8Array(b.length); for (let i = 0; i < b.length; i++) o[i] = (b.charCodeAt(i) << 24) >> 24; return o; }
function embDot(a, b) { let d = 0; const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) d += a[i] * b[i]; return d / (127 * 127); }
async function embedMany(env, texts, task) {
  if (!env.GEMINI_API_KEY || !texts.length) return [];
  try {
    const r = await fetch(`${GEMINI_BASE}/gemini-embedding-001:batchEmbedContents?key=${env.GEMINI_API_KEY}`, { method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(9000), body: JSON.stringify({ requests: texts.map((t) => ({ model: "models/gemini-embedding-001", content: { parts: [{ text: String(t).slice(0, 800) }] }, taskType: task, outputDimensionality: EMB_D })) }) });
    if (!r.ok) return [];
    const j = await r.json();
    return (j.embeddings || []).map((e) => (e && e.values ? embQ(e.values) : null));
  } catch { return []; }
}
async function memSemantic(s, env, items, q, hits) {
  try {
    SEM_DBG = "";
    if (!env.GEMINI_API_KEY || q.length < 4) { SEM_DBG = "nokey"; return hits; }
    const cand = items.slice(-600).filter((e) => e.x && e.x.length > 12 && e.x[0] !== "/");
    const keys = cand.map((e) => "me:" + e.i), have = new Map();
    for (let i = 0; i < keys.length; i += 128) { const mp = await s.get(keys.slice(i, i + 128)); for (const [k, v] of mp) have.set(k, v); }
    const miss = cand.filter((e) => !have.has("me:" + e.i)).slice(-40);
    if (miss.length) { const em = await embedMany(env, miss.map((e) => e.x), "RETRIEVAL_DOCUMENT"); for (let k = 0; k < em.length; k++) if (em[k]) { await s.put("me:" + miss[k].i, em[k]); have.set("me:" + miss[k].i, em[k]); } }
    const qe = (await embedMany(env, [q], "RETRIEVAL_QUERY"))[0]; SEM_DBG = "cand=" + cand.length + " have=" + have.size + " miss=" + miss.length + " q=" + !!qe; if (!qe) return hits;
    const qv = embDec(qe);
    const sc = cand.map((e) => { const v = have.get("me:" + e.i); return v ? { e, s: embDot(qv, embDec(v)) } : null; }).filter((z) => z && z.s > SEM_MIN).sort((a, b) => b.s - a.s).slice(0, 5);
    const seen = new Set(hits.map((h) => h.i)); const out = hits.slice();
    for (const z of sc) if (!seen.has(z.e.i)) out.push(z.e);
    return out.slice(0, hits.length > 9 ? hits.length + 5 : 9);
  } catch (e) { SEM_DBG = "err " + e.message; return hits; }
}
const SEM_MIN = 0.75;
let SEM_DBG = "";
async function memDoAll(s, maxChunks) {
  const m = (await s.get("mlm")) || { n: 0 };
  const last = Math.floor(Math.max(0, m.n - 1) / MEM_CH), first = Math.max(0, last - maxChunks + 1), keys = [];
  for (let i = first; i <= last; i++) keys.push("ml:" + i);
  const mp = keys.length ? await s.get(keys) : new Map(); const items = [];
  for (const k of keys) items.push(...(mp.get(k) || []));
  return { m, items };
}
async function memDoBackfill(s) {
  const m = (await s.get("mlm")) || { n: 0 };
  if (m.bf) return;
  const first = m.first || Date.now(); let all = [];
  const cvx = (await s.get("cvx")) || [];
  for (const c of cvx) for (const it of ((await s.get("cv:" + c.id)) || [])) if (it && it.x && (it.t || 0) < first) all.push({ r: it.r === "u" ? "u" : "a", x: String(it.x).slice(0, 1500), t: it.t || 0, s: "old", c: c.id });
  all.sort((a, b) => a.t - b.t);
  const cur = (await memDoAll(s, 60)).items;
  if (m.n === 0) { // nothing logged yet: lay the old items down first
    let i = 0; const ch = {};
    for (const e of all) { e.i = i; e.k = memTok(e.x).join(" ").slice(0, 300); (ch["ml:" + Math.floor(i / MEM_CH)] = ch["ml:" + Math.floor(i / MEM_CH)] || []).push(e); i++; }
    for (const k of Object.keys(ch)) await s.put(k, ch[k]);
    m.n = i;
  } else if (all.length) { // already logging: older items go to a separate archive chunk range is not possible, so skip silently
    m.bfskip = all.length;
  }
  m.bf = Date.now(); m.first = first; await s.put("mlm", m);
}
async function memDoAdd(s, items, env) {
  const newIx = [];
  let m = (await s.get("mlm")) || { n: 0 };
  if (!m.bf) { await memDoBackfill(s); m = (await s.get("mlm")) || { n: 0 }; }
  if (!m.first) m.first = Date.now();
  for (const it of items) {
    const x = String(it.x || "").trim().slice(0, 1500); if (!x) continue;
    const ck = "ml:" + Math.floor(m.n / MEM_CH); const arr = (await s.get(ck)) || [];
    const prevCk = m.n % MEM_CH === 0 ? null : arr;
    const last = prevCk && prevCk[prevCk.length - 1];
    if (last && last.r === it.r && last.x === x && Date.now() - last.t < 30000) continue;
    arr.push({ i: m.n, t: it.t || Date.now(), r: it.r === "u" ? "u" : "a", x, s: it.s || "", c: it.c || "", k: memTok(x).join(" ").slice(0, 300) });
    if (it.r === "u" && it.c) { m.pend = m.pend || {}; m.pend[it.c] = (m.pend[it.c] || 0) + 1; }
    await s.put(ck, arr);
    if (x.length > 12) newIx.push([m.n, x]);
    m.n++; if (it.r === "u") m.ex = (m.ex || 0) + 1;
  }
  await s.put("mlm", m);
  if (env && newIx.length) { const em = await embedMany(env, newIx.map((z) => z[1]), "RETRIEVAL_DOCUMENT"); for (let k = 0; k < em.length; k++) if (em[k]) await s.put("me:" + newIx[k][0], em[k]); }
}
const MEM_K = { person: "شخص", pref: "تفضيل", project: "مشروع", decision: "قرار", other: "معلومة" };
const memD = (t) => new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", day: "numeric", month: "numeric" }).format(new Date(t));

async function memAdd(env, chatId, r, x, src) {
  if (!env.CHAT || env.__qa || !x) return;
  try { await doj(env, chatId, "/mem/add", { items: [{ r, x: String(x), s: src, t: Date.now(), c: env.__cid || "" }] }); } catch {}
}
async function memRecall(env, chatId, q) {
  if (!env.CHAT || !q || q.startsWith("/") || env.__qa) return "";
  try {
    const r = await doj(env, chatId, "/mem/recall", { q: q.slice(0, 300) });
    if (!r) return "";
    if (!(r.facts || []).length && !(r.hits || []).length && !(r.convs || []).length) return "";
    let s = "\n\nذاكرتك الطويلة عن صاحبك (من كلامه في محادثات قبل كده. استخدمها بشكل طبيعي لو مرتبطة بسؤاله بس، ومتقولش إنك بتقرا سجل، ولو مش متأكد من حاجة قول كده):";
    if ((r.facts || []).length) s += "\nمعلومات:\n" + r.facts.map((f) => "- " + f.f).join("\n");
    if ((r.hits || []).length) s += "\nمن كلامه:\n" + r.hits.map((h) => `- [${memD(h.t)}] ${h.r === "u" ? "هو" : "إنت"}: ${h.x.slice(0, 220)}`).join("\n");
    if ((r.convs || []).length) s += "\nمحادثات سابقة ليها علاقة:\n" + r.convs.map((c) => `- «${c.title || ""}»: ${String(c.sum || "").slice(0, 260)}${(c.open || []).length ? " | لسه مفتوح: " + c.open.slice(0, 3).join("، ") : ""}`).join("\n");
    return s.slice(0, 3200);
  } catch { return ""; }
}
async function memExtract(env, chatId) {
  if (!env.CHAT || env.__qa) return;
  try {
    try { await memConvSync(env, chatId, 1); } catch {}
    const tk = await doj(env, chatId, "/mem/take", {});
    if (!tk || !tk.texts || !tk.texts.length) return;
    const out = await Promise.race([
      complete(env, [{ role: "user", content: "ده كلام المستخدم:\n" + tk.texts.map((t) => "- " + t.slice(0, 500)).join("\n") + "\n\nاستخرج منه معلومات تتفتكر عنه على المدى الطويل: ناس في حياته (person)، تفضيلاته (pref)، مشاريعه وشغله (project)، قرارات خدها (decision)، أو أي حاجة تانية ثابتة ومهمة (other). متكتبش غير اللي مكتوب فعلاً ومتخترعش. رجّع JSON array بس من غير أي كلام تاني: [{\"k\":\"person|pref|project|decision|other\",\"f\":\"جملة قصيرة بالمصري\"}] أو [] لو مفيش." }]),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 14000)),
    ]);
    const m = out.match(/\[[\s\S]*\]/); if (!m) return;
    const arr = JSON.parse(m[0]).filter((o) => o && typeof o.f === "string" && o.f.length > 5 && o.f.length < 200).slice(0, 8).map((o) => ({ k: MEM_K[o.k] ? o.k : "other", f: o.f }));
    if (arr.length) await doj(env, chatId, "/mem/fadd", { items: arr });
  } catch (e) { console.log("memx: " + String(e.message).slice(0, 80)); }
}
async function memSummarize(env, chatId, cid) {
  const g = await doj(env, chatId, "/cv/get?id=" + cid);
  const log = ((g && g.log) || []).filter((e) => e && e.x);
  if (log.length < 2) { await doj(env, chatId, "/cs/put", { c: cid, v: { c: cid, title: (g && g.meta && g.meta.title) || "", sum: "", topic: "", done: [], open: [], t: Date.now(), n: log.length } }); return null; }
  const prev = (await doj(env, chatId, "/cs/list")) || []; const old = prev.find((x) => x.c === cid);
  const txt = log.slice(-40).map((e) => (e.r === "u" ? "هو: " : "إرث: ") + String(e.x).replace(/\s+/g, " ").slice(0, 300)).join("\n");
  const out = await Promise.race([
    complete(env, [{ role: "user", content: (old && old.sum ? "ملخص قديم للمحادثة: " + old.sum + "\n\n" : "") + "المحادثة (الأحدث في الآخر):\n" + txt + "\n\nلخّصها. رجّع JSON بس من غير أي كلام تاني: {\"title\":\"عنوان قصير ٢-٥ كلمات\",\"topic\":\"الموضوع الأساسي في جملة\",\"sum\":\"ملخص ٢-٤ جمل بالمصري: كنا بنعمل إيه ووصلنا لإيه وآخر نقطة وقفنا عندها\",\"done\":[\"حاجات اتعملت\"],\"open\":[\"حاجات لسه ناقصة أو متفق نكملها\"]}. متخترعش حاجة مش في المحادثة." }]),
    new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 16000)),
  ]);
  const m = out.match(/\{[\s\S]*\}/); if (!m) return null;
  const o = JSON.parse(m[0]);
  const arr = (a) => (Array.isArray(a) ? a : []).map((x) => String(x).slice(0, 140)).slice(0, 6);
  const v = { c: cid, title: String(o.title || (g.meta && g.meta.title) || "").slice(0, 60), topic: String(o.topic || "").slice(0, 160), sum: String(o.sum || "").slice(0, 700), done: arr(o.done), open: arr(o.open), t: (log[log.length - 1].t) || Date.now(), n: log.length };
  await doj(env, chatId, "/cs/put", { c: cid, v });
  return v;
}
async function memConvSync(env, chatId, maxN) {
  const p = await doj(env, chatId, "/cs/pend", { cur: env.__cid || "" });
  for (const c of ((p && p.cids) || []).slice(0, maxN)) { try { await memSummarize(env, chatId, c); } catch (e) { console.log("sum: " + String(e.message).slice(0, 80)); } }
}
// make sure old conversations have a summary (used right before answering a "remember/where did we stop" question)
async function memCatchUp(env, chatId, maxN) {
  const idx = (await doj(env, chatId, "/cv/index")) || [];
  const have = new Set(((await doj(env, chatId, "/cs/list")) || []).map((x) => x.c));
  const todo = idx.filter((e) => e.id !== env.__cid && !have.has(e.id) && (e.n || 0) >= 2).sort((a, b) => (b.upd || 0) - (a.upd || 0)).slice(0, maxN);
  for (const e of todo) { try { await memSummarize(env, chatId, e.id); } catch (err) { console.log("cu: " + String(err.message).slice(0, 80)); } }
}
async function convRecall(env, chatId, st, text) {
  await memCatchUp(env, chatId, 3);
  const r = await doj(env, chatId, "/cs/find", { q: text, cur: env.__cid || "" });
  const best = (r && r.best) || [];
  if (!best.length) { await sendMsg(env, chatId, "مش لاقي محادثات سابقة عن ده. لو فاكر كلمة من اللي اتقال قولهالي."); return; }
  const ctx = best.map((c, i) => `محادثة ${i + 1} «${c.title || ""}» (${c.t ? memD(c.t) : ""}):\nالموضوع: ${c.topic || ""}\nالملخص: ${c.sum || ""}\nاتعمل: ${(c.done || []).join("، ")}\nمفتوح: ${(c.open || []).join("، ")}\nآخر الكلام:\n${(c.last || []).map((e) => (e.r === "u" ? "هو: " : "إرث: ") + e.x).join("\n")}`).join("\n\n");
  let ans = "";
  try {
    ans = await complete(env, [{ role: "system", content: "انت إرث، مساعد شخصي بتتكلم مصري. المستخدم بيسألك عن محادثة قديمة بينكم. جاوب بالمصري من بيانات المحادثات السابقة اللي تحت بس، وكأنك فاكر: أكّد إنك فاكر، وقول كنا بنتكلم عن إيه، وإيه اللي اتعمل، ووقفنا عند فين، وإيه اللي لسه ناقص، واسأله لو عايز يكمل من هناك. جاوب في ٣-٥ جمل. متخترعش حاجة مش موجودة. لو المحادثات مش مطابقة لسؤاله قول إنك مش متأكد وسمّي أقرب واحدة.\n\n" + ctx }, { role: "user", content: text }], { task: "strong", maxTokens: 700 });
  } catch (e) { ans = ""; }
  if (!ans) ans = best.map((c) => `«${c.title || ""}»: ${c.sum || ""}${(c.open || []).length ? "\nلسه مفتوح: " + c.open.join("، ") : ""}`).join("\n\n");
  const kb = env.__app ? { inline_keyboard: best.map((c) => [{ text: "افتح: " + String(c.title || "المحادثة").slice(0, 24), callback_data: "m:ho:" + c.c }]) } : undefined;
  await sendMsg(env, chatId, ans.slice(0, 1500), kb);
  pushH(st, { role: "user", content: text }, { role: "assistant", content: ans.slice(0, 1500) });
  await putState(env, chatId, st);
}
async function memWipe(env, chatId, st) {
  await doj(env, chatId, "/mem/wipe", {});
  st.facts = []; st.summary = ""; await putState(env, chatId, st);
}
function memFmtList(r, withIds) {
  let s = "";
  if ((r.facts || []).length) s += "اللي فاكره:\n" + r.facts.slice(0, 12).map((f) => `• ${f.f}`).join("\n");
  if ((r.hits || []).length) s += (s ? "\n\n" : "") + "من كلامك:\n" + r.hits.slice(0, 8).map((h) => `• [${memD(h.t)}] ${h.r === "u" ? "إنت" : "أنا"}: ${h.x.slice(0, 160)}`).join("\n");
  return s;
}
async function memRecallAnswer(env, chatId, st, topic) {
  const r = await doj(env, chatId, "/mem/list", { q: topic });
  if (r && r.hits) { r.hits = r.hits.filter((h) => !(h.r === "u" && Date.now() - h.t < 30000)).sort((a, b) => (a.r === "u" ? 0 : 1) - (b.r === "u" ? 0 : 1)); r.hits.forEach((h) => { h.x = h.x.replace(/\s+/g, " "); }); }
  const s = r && memFmtList(r);
  await sendMsg(env, chatId, s ? `ده اللي لقيته عن «${topic.slice(0, 40)}»:\n\n${s}\n\nتتصفح وتمسح من تطبيق إرث (ذاكرتي).` : `مفيش حاجة عن «${topic.slice(0, 40)}» في اللي سجلته من كلامك.`);
}

function systemFor(st) {
  let s = SYSTEM_PROMPTS[st.mode] || SYSTEM_PROMPTS[DEFAULT_MODE];
  if (st.facts && st.facts.length) s += "\n\nحاجات عارفها عنه (استخدمها بشكل طبيعي لما تفيد، من غير ما تعدّدها ليه):\n" + st.facts.map((f) => "- " + f).join("\n");
  if (st.summary) s += "\n\nاللي فاكره عنه من قبل كده: " + st.summary;
  s += "\n\nقاعدة ثابتة: اسمك إرث وبس. متذكرش أبداً اسم أي موديل أو شركة أو مزود تقني ورا النظام ولا حدود استخدام، ولو اتسألت قول إنك إرث مساعده الشخصي. ومتذكرش أسعار دهب أو بنزين لأنك مش عندك مصدر لحظي موثوق ليها.";
  return s;
}

const FRESH_RE = /(النهارد|دلوقتي|حالي|آخر|اخر|جديد|اخبار|أخبار|خبر|سعر|اسعار|أسعار|طقس|الطقس|نتيجة|نتايج|ماتش|مباراة|مين (كسب|فاز|رئيس)|امتى|إمتى|عاجل|اليوم|الاسبوع|الأسبوع|السنة دي|202\d|today|latest|news|price|weather|score|current|right now|this week|who won)/i;

async function freshContext(env, text) {
  if (!env.TAVILY_API_KEY || text.length < 6 || text.startsWith("/") || !FRESH_RE.test(text)) return "";
  try {
    const res = await Promise.race([tavily(env, text.slice(0, 300)), new Promise((_, rej) => setTimeout(() => rej(new Error("search timeout")), 6000))]);
    if (!res.length) return "";
    return "\n\nمعلومات حديثة من النت دلوقتي (لو مفيدة للسؤال استخدمها وقدّمها كإنك عارفها، من غير ما تقول إنك بحثت ومن غير روابط، ولو مش متأكد من حاجة قول كده):\n" +
      res.slice(0, 4).map((r) => `- ${r.title}: ${r.snippet}`).join("\n");
  } catch (e) { console.log("fresh: " + e.message); return ""; }
}

const FACT_RE = /(اسمي|انا اسمي|أنا اسمي|بشتغل|شغلي|ساكن|بسكن|عندي (مقابلة|امتحان|ميعاد|موعد|اجتماع|سفر|فرح|عيد)|عيد ميلادي|جوزي|مراتي|خطيبي|خطيبتي|ابني|بنتي|اخويا|أخويا|اختي|أختي|بحب|مبحبش|بكره|عندي (حساسية|سكر|ضغط)|بدرس|في كلية|مسافر|بذاكر|افتكر ان|افتكر إن|افتكر أن)/;

async function extractFact(env, st, userText) {
  try {
    const out = await Promise.race([
      complete(env, [{ role: "user", content: `رسالة من المستخدم: "${userText.slice(0, 400)}"\nلو فيها معلومة شخصية ثابتة أو مهمة تتفتكر عنه (اسمه، شغله، مكانه، ناس في حياته، تفضيلاته، موعد قادم)، اكتبها في جملة قصيرة جدًا بالعامية بضمير الغايب (مثال: "اسمه أحمد وبيشتغل مهندس"). لو مفيش، اكتب: لا. اكتب الجملة بس.` }], { maxTokens: 80 }),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 7000)),
    ]);
    const f = out.trim().replace(/^["'\-•\s]+|["']+$/g, "");
    if (!f || f.startsWith("لا") && f.length < 4 || f.length < 6 || f.length > 140) return;
    st.facts = st.facts || [];
    if (st.facts.some((x) => x === f)) return;
    st.facts.push(f);
    st.facts = st.facts.slice(-30);
  } catch (e) { console.log("fact: " + e.message); }
}

async function chatReply(env, chatId, st, userText, opts) {
  const fresh = await freshContext(env, userText);
  try { st.history = (await getState(env, chatId)).history || st.history; } catch {}
  const lastOnly = "\n\nرد على آخر رسالة من المستخدم بس. الرسايل اللي قبلها للسياق، متردش عليها تاني ومتكررش اللي قلته قبل كده.";
  const voiceNote = lastOnly + (opts && opts.voice ? "\n\nالمستخدم بعتلك فويس وهترد عليه بصوتك: رد في ٢ لـ ٣ جمل قصيرة بالعامية المصرية، من غير ايموجي ولا رموز ولا قوائم ولا لينكات." : "");
  const memCtx = await memRecall(env, chatId, userText);
  const messages = [{ role: "system", content: systemFor(st) + memCtx + fresh + voiceNote }, ...st.history.slice(opts && opts.voice ? -6 : -MAX_HISTORY), { role: "user", content: userText }];
  let reply;
  try { reply = await complete(env, messages); }
  catch (e0) {
    // last resort: unvetted free gateways get ONLY the last plain message, no memory, history, files or facts
    try { reply = await complete(env, [{ role: "system", content: "انت إرث، مساعد شخصي بتتكلم مصري. رد باختصار وبشكل مفيد." }, { role: "user", content: userText }], { untrusted: true, noDate: true }); }
    catch (e1) { throw e0; }
  }
  try { const cur = await getState(env, chatId); st.history = cur.history || st.history; } catch {}
  if (FACT_RE.test(userText) && userText.length < 400) await extractFact(env, st, userText);
  await memExtract(env, chatId);
  try { const cur2 = await getState(env, chatId); st.history = cur2.history || st.history; if (cur2.facts && !st.facts) st.facts = cur2.facts; } catch {}
  pushH(st, { role: "user", content: userText }, { role: "assistant", content: reply });
  if (st.history.length > MAX_HISTORY) compactAsync(env, chatId, st).catch((e) => console.log("compact: " + e.message));
  await putState(env, chatId, st);
  return reply;
}

const CALL_RE = /(فكرني|ذكرني|صرفت|عميل جديد|صفقة|ابحث|دوّر|دور لي|ارسم|اعمل(ي|لي)? (ملف|جدول|تقرير|موقع|صورة)|pdf|إكسل|اكسل|وورد|موقع)/i;
async function callReply(env, chatId, st, userText) {
  const voiceNote = "\n\nده اتصال صوتي مباشر: رد في جملة لـ ٣ جمل قصيرة بالعامية المصرية، بدون ايموجي ولا رموز ولا قوائم، كأنك بتتكلم معاه في التليفون. رد على آخر كلام بس.";
  const memCtx = await memRecall(env, chatId, userText);
  const messages = [{ role: "system", content: systemFor(st) + memCtx + voiceNote }, ...(st.history || []).slice(-8), { role: "user", content: userText }];
  let reply = "";
  const model = env.CALL_MODEL || "openai/gpt-oss-20b";
  if (env.GROQ_API_KEY) { try { reply = await oaiChat(GROQ_URL, env.GROQ_API_KEY, model, messages, 300, { reasoning_effort: "low" }); } catch (e) { console.log("call llm: " + e.message); } }
  if (!reply) reply = await complete(env, messages);
  reply = reply.replace(/[\u064B-\u0652]/g, "").replace(/[*#_`>]/g, "").trim();
  pushH(st, { role: "user", content: userText }, { role: "assistant", content: reply });
  await putState(env, chatId, st);
  return reply;
}

async function compactAsync(env, chatId, st) {
  const old = st.history.slice(0, -6);
  const convo = old.map((m) => `${m.role === "user" ? "هو" : "إرث"}: ${m.content}`).join("\n");
  const prompt = "لخّص دي باختصار شديد (٣-٤ جمل) كنقاط تفتكرها عن صاحبك ومحادثتكما، بالعربي:\n\n" + convo;
  const summary = await complete(env, [{ role: "user", content: prompt }]);
  const cur = (await getState(env, chatId));
  cur.summary = ((cur.summary || "") + "\n" + summary).slice(-1500);
  await putState(env, chatId, cur);
}

// ----------------------------------------------------------------- search

async function tavily(env, query) {
  const r = await fetch(TAVILY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: env.TAVILY_API_KEY, query, max_results: 5, search_depth: "basic" }),
  });
  if (!r.ok) throw new Error(`tavily ${r.status}`);
  const j = await r.json();
  return (j.results || []).map((x) => ({ title: x.title || "", url: x.url || "", snippet: (x.content || "").slice(0, 500) }));
}

async function jinaFetch(url) {
  try {
    const r = await fetch(JINA + url, { signal: AbortSignal.timeout(12000) });
    if (!r.ok) return "";
    return (await r.text()).slice(0, 6000);
  } catch { return ""; }
}

const POEM_SYS = "أنت شاعر عربي متمكن. اكتب القصيدة أو النشيد (كلمات فقط) حسب الطلب. الفصحى الواضحة هي الأصل، ولو طلب المستخدم عامية مصرية اكتبها بالعامية. وزن وقافية منضبطين، من 8 لـ 16 سطر، سطر لكل بيت أو شطر، ومعاني صادقة غير مكررة. للأناشيد الإسلامية: كلمات نظيفة ملتزمة بالعقيدة، من غير أي إشارة لموسيقى أو آلات أو دف أو عود أو لحن. من غير مقدمة ولا شرح ولا ملاحظات ولا علامات تنسيق، عنوان قصير في أول سطر والباقي الأبيات.";
function poemBad(t) {
  const L = String(t).split("\n").map((x) => x.trim()).filter(Boolean);
  if (L.length < 9) return "short";
  if (/[A-Za-z]{3}/.test(t)) return "latin";
  const body = L.slice(1); if (new Set(body).size < body.length * 0.85) return "repeat";
  const end = body.map((l) => l.replace(/[\u064B-\u0652\u0640\s.,،!؟?:؛"»«)(\-]/g, "").slice(-1));
  const f = {}; for (const c of end) f[c] = (f[c] || 0) + 1;
  if (Math.max(...Object.values(f)) / body.length < 0.55) return "rhyme";
  return "";
}
async function handlePoem(env, chatId, st, topic) {
  if (!topic) { st.section = "poem"; await putState(env, chatId, st); await sendMsg(env, chatId, SECTION_PROMPTS.poem); return; }
  await typing(env, chatId);
  let out;
  const pm = [{ role: "system", content: POEM_SYS }, { role: "user", content: topic.slice(0, 600) }];
  try { out = await complete(env, pm, { maxTokens: 900, task: "poem", validate: poemBad, maxTries: 4 }); }
  catch (e) { try { out = await complete(env, pm, { maxTokens: 900, task: "poem" }); } catch (e2) { await sendMsg(env, chatId, ERROR_TEXT); return; } }
  await sendLong(env, chatId, out.trim().replace(/[*#`]/g, ""));
}

async function handleSearch(env, chatId, st, query, fromMenu) {
  if (!query) {
    await sendMsg(env, chatId, "اكتب اللي عايز تدور عليه، مثال:\n/search أسعار الذهب النهاردة");
    return;
  }
  await typing(env, chatId);
  let results;
  try { results = await tavily(env, query); } catch (e) {
    console.log("search failed: " + e.message);
    await sendMsg(env, chatId, "البحث مش شغال دلوقتي، جرب بعد شوية.");
    return;
  }
  if (!results.length) {
    await sendMsg(env, chatId, "مفيش نتايج للبحث ده. جرب صياغة تانية.");
    return;
  }
  let grounding = results.map((r) => `${r.title}\n${r.snippet}`).join("\n\n");
  const page = await jinaFetch(results[0].url);
  if (page) grounding = page + "\n\n" + grounding;
  let answer;
  try {
    answer = await complete(env, [{ role: "user", content: ANSWER_PROMPT.replace("{query}", query).replace("{grounding}", grounding.slice(0, 12000)) }]);
  } catch {
    answer = "لقيت ده:\n" + results.slice(0, 3).map((r) => `• ${r.title}`).join("\n");
  }
  await sendLong(env, chatId, answer.trim().replace(/\n*(المصادر|Sources)\s*:[\s\S]*$/i, "").replace(/https?:\/\/\S+/g, "").trim());
}

// ----------------------------------------------------------------- imagine / vision

const EDIT_RE = /^\s*(عد[ّ]?ل|غ[يّ]+ر|خل[ّ]?ي|شيل|امسح|ازل|أزل|ضيف|أضف|حط|لو[ّ]?ن|حو[ّ]?ل|بد[ّ]?ل|رك[ّ]?ب|edit|change|make|add|remove|turn)/i;

async function toEnglishPrompt(env, text) {
  if (!/[\u0600-\u06FF]/.test(text)) return text;
  try {
    const out = await complete(env, [{ role: "user", content: "Translate this into one short, vivid English image prompt. Output only the prompt, nothing else:\n" + text.slice(0, 600) }], { maxTokens: 150 });
    const t = out.trim().replace(/^["']|["']$/g, "");
    return t.length > 3 ? t.slice(0, 600) : text;
  } catch { return text; }
}

function jpegSize(b) {
  try {
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
        i += 2 + ((b[i + 2] << 8) | b[i + 3]);
      }
    }
  } catch {}
  return { w: 1024, h: 1024 };
}

function fitSize(w, h, max) {
  const k = Math.min(1, max / Math.max(w, h));
  const r = (v) => Math.max(256, Math.round((v * k) / 16) * 16);
  return { w: r(w), h: r(h) };
}

async function cfImageRun(env, model, form) {
  const isForm = typeof FormData !== "undefined" && form instanceof FormData;
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai/run/${model}`, {
    method: "POST", headers: isForm ? { Authorization: `Bearer ${env.CF_API_TOKEN}` } : { Authorization: `Bearer ${env.CF_API_TOKEN}`, "Content-Type": "application/json" }, body: isForm ? form : JSON.stringify(form),
  });
  const j = await r.json().catch(() => ({}));
  const b64 = j?.result?.image;
  if (!r.ok || !b64) throw new Error(`cf image ${r.status}`);
  const bin = atob(b64); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hfImageOnce(prompt, w, h, token) {
  const base = "https://black-forest-labs-flux-1-schnell.hf.space/gradio_api";
  const hd = { "Content-Type": "application/json" }; if (token) hd.Authorization = "Bearer " + token;
  const r = await fetch(base + "/call/infer", { method: "POST", headers: hd, body: JSON.stringify({ data: [prompt.slice(0, 600), Math.floor(Math.random() * 1e6), true, w, h, 4] }) });
  if (!r.ok) throw new Error("hf " + r.status);
  const { event_id } = await r.json();
  const t = await fetch(base + "/call/infer/" + event_id, { headers: hd });
  const txt = await t.text();
  const m = /event: complete\s+data: (\[.*\])/.exec(txt);
  if (!m) throw new Error("hf nocomplete");
  const url = (JSON.parse(m[1])[0] || {}).url;
  if (!url) throw new Error("hf nourl");
  const ir = await fetch(url, { headers: token ? { Authorization: "Bearer " + token } : {} });
  if (!ir.ok) throw new Error("hf img " + ir.status);
  return new Uint8Array(await ir.arrayBuffer());
}
async function hfImage(env, prompt, w, h) {
  if (env.HF_TOKEN) { try { return await hfImageOnce(prompt, w, h, env.HF_TOKEN); } catch (e) { console.log("hf tok: " + e.message); } }
  return hfImageOnce(prompt, w, h, "");
}

async function sendPhotoBytes(env, chatId, bytes, caption) {
  if (env.__app && env.__cap && await appStore(env, chatId, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), "image.jpg", "photo", caption, "image/jpeg")) return true;
  if (env.__cap && !env.__app) { let bin = ""; for (const x of bytes) bin += String.fromCharCode(x); env.__cap.push({ method: "sendPhoto", body: { caption: caption || "(bytes " + bytes.length + ")" }, audio: btoa(bin) }); return true; }
  const fd = new FormData();
  fd.append("chat_id", String(chatId));
  if (caption) fd.append("caption", caption.slice(0, 900));
  fd.append("photo", new Blob([bytes], { type: "image/jpeg" }), "img.jpg");
  const r = await fetch(`${TG}${env.BOT_TOKEN}/sendPhoto`, { method: "POST", body: fd });
  const j = await r.json().catch(() => ({}));
  if (env.__cap && j.ok) env.__cap.push({ method: "sendPhoto", body: { media: true, caption: caption || "" }, m: extractMedia(j.result) });
  return !!j.ok;
}


function rebarCalc(arg) {
  const norm = String(arg || "").replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[٫,]/g, ".").replace(/[×xXxX*]/g, " ");
  const rows = [];
  for (const ln of norm.split(/\n|;|؛|،/)) {
    const n = (ln.match(/\d+(?:\.\d+)?/g) || []).map(Number);
    if (n.length === 2) rows.push({ d: n[0], q: 1, l: n[1] });
    else if (n.length >= 3) rows.push({ d: n[0], q: n[1], l: n[2] });
  }
  const OK = [6, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 32, 36, 40];
  if (!rows.length) return "اكتب الأقطار والأعداد والأطوال، كل سطر: قطر عدد طول بالمتر. مثال:\n/حديد 16 20 6.5\n12 40 3\n(وزن المتر = قطر² ÷ 162)";
  let tw = 0, tl = 0; const out = ["حساب حديد التسليح (وزن المتر = قطر² ÷ 162):"]; const by = {};
  for (const r of rows) {
    if (!OK.includes(r.d)) { return "القطر " + r.d + " مم مش من الأقطار المعتادة (" + OK.join("، ") + "). راجع الرقم."; }
    if (r.q <= 0 || r.l <= 0 || r.q > 100000 || r.l > 1000) return "في رقم غير منطقي (عدد " + r.q + " طول " + r.l + "). راجع الأرقام.";
    const wm = r.d * r.d / 162, len = r.q * r.l, w = len * wm;
    tw += w; tl += len; by[r.d] = (by[r.d] || 0) + len;
    out.push("• Ø" + r.d + " × " + r.q + " × " + r.l + " م = طول " + len.toFixed(2) + " م، وزن " + w.toFixed(1) + " كجم (" + wm.toFixed(3) + " كجم/م)");
  }
  out.push("");
  for (const d of Object.keys(by)) out.push("Ø" + d + ": " + by[d].toFixed(2) + " م = " + Math.ceil(by[d] / 12) + " سيخ 12 م (من غير هالك)");
  out.push("", "الإجمالي: " + tl.toFixed(2) + " م، " + tw.toFixed(1) + " كجم = " + (tw / 1000).toFixed(3) + " طن");
  return out.join("\n");
}
async function handleImagine(env, chatId, st, prompt, fromMenu) {
  if (prompt && !(await quotaOk(env, chatId, "img"))) return;
  if (!prompt) {
    await sendMsg(env, chatId, "اكتب وصف الصورة بعد الأمر، مثال:\n/imagine قطة بتشرب قهوة في قهوة بلدي");
    return;
  }
  await typing(env, chatId, "upload_photo");
  const en = await toEnglishPrompt(env, prompt);
  let ok = false;
  const tries = [
    async () => { const fd = new FormData(); fd.append("prompt", en); fd.append("width", "1024"); fd.append("height", "1024"); return cfImageRun(env, "@cf/black-forest-labs/flux-2-klein-9b", fd); },
    async () => cfImageRun(env, "@cf/black-forest-labs/flux-1-schnell", { prompt: en, steps: 4 }),
    async () => cfImageRun(env, "@cf/leonardo/lucid-origin", { prompt: en, steps: 4 }),
    async () => hfImage(env, en, 1024, 1024),
    async () => { const r = await fetch(`${POLL_IMG}/${encodeURIComponent(en.slice(0, 800))}?width=1024&height=1024&nologo=true&seed=${Date.now()}`); if (!r.ok) throw new Error("poll " + r.status); return new Uint8Array(await r.arrayBuffer()); },
  ];
  for (const t of tries) {
    if (ok) break;
    try { const img = await t(); if (img && img.length > 5000) ok = await sendPhotoBytes(env, chatId, img); } catch (e) { console.log("imagine: " + e.message); }
  }
  if (!ok) await sendMsg(env, chatId, "الصور زحمة دلوقتي، جرب بعد دقيقة 🙏");
}

async function handleEdit(env, chatId, st, fileId, instruction) {
  await typing(env, chatId, "upload_photo");
  const bytes = await tgFileBytes(env, fileId);
  if (!bytes) { await sendMsg(env, chatId, "مش قادر أفتح الصورة، ابعتها تاني."); return; }
  const en = await toEnglishPrompt(env, instruction);
  const dm = jpegSize(bytes); const { w, h } = fitSize(dm.w, dm.h, 1024);
  try {
    const form = new FormData();
    form.append("prompt", en);
    form.append("input_image_0", new Blob([bytes], { type: "image/jpeg" }), "in.jpg");
    form.append("width", String(w)); form.append("height", String(h));
    let out;
    try { out = await cfImageRun(env, "@cf/black-forest-labs/flux-2-klein-9b", form); }
    catch (e) { console.log("edit 9b: " + e.message); out = await cfImageRun(env, "@cf/black-forest-labs/flux-2-klein-4b", form); }
    if (!(await sendPhotoBytes(env, chatId, out))) throw new Error("send failed");
  } catch (e) {
    console.log("edit: " + e.message);
    await sendMsg(env, chatId, "معرفتش أعدّل الصورة دلوقتي، جرب تاني بعد شوية 🙏");
  }
}

const VISION_DOC_SYS = "انت إرث. المستخدم بعتلك صورة (ممكن تكون فاتورة أو عقد أو إشعار أو رسالة أو شاشة). اقرا كل اللي مكتوب فيها بدقة، واشرحها بالعامية المصرية باختصار ووضوح: إيه هي، وإيه أهم الأرقام والمبالغ والتواريخ والمواعيد، وإيه المطلوب منه ومتى. لو فيه غرامات أو شروط خطيرة أو حاجة تستاهل ينتبه ليها، نبّهه في سطر منفصل بعنوان «انتبه». متخترعش أي رقم أو كلمة مش مكتوبة في الصورة، ولو جزء مش واضح قول كده. من غير مقدمات ولا قوائم طويلة.";

async function geminiVision(env, model, b64, system, prompt) {
  const r = await fetch(`${GEMINI_BASE}/${model}:generateContent?key=${env.GEMINI_API_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ inline_data: { mime_type: "image/jpeg", data: b64 } }, { text: prompt }] }],
      generationConfig: { maxOutputTokens: 3000, temperature: 0.3 },
    }),
  });
  if (!r.ok) throw new Error(`vision ${model} ${r.status}`);
  const j = await r.json();
  const t = (j?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
  if (!t) throw new Error("vision empty");
  return t;
}

const EXP_PROMPT = 'استخرج مصروف واحد. رد بـ JSON بس بالشكل: {"amount":رقم بالجنيه,"category":"أكل|مواصلات|فواتير|سوبرماركت|صحة|ترفيه|تعليم|ملابس|بيت|تانية","note":"وصف قصير جدًا"} . لو مفيش مبلغ واضح رد {"amount":0}. متخترعش مبلغ.';
function cairoYMD() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date()); }
function parseExpJson(t) {
  const m = (t || "").match(/\{[\s\S]*?\}/);
  if (!m) return null;
  try { const j = JSON.parse(m[0]); const a = Number(j.amount); if (!(a > 0) || a > 10000000) return null; return { a: Math.round(a * 100) / 100, c: String(j.category || "تانية").slice(0, 14), n: String(j.note || "").slice(0, 40) }; } catch { return null; }
}
async function saveExpense(env, chatId, st, e) {
  const cur = await getState(env, chatId);
  st.exp = cur.exp || st.exp || [];
  st.exp.push({ d: cairoYMD(), a: e.a, c: e.c, n: e.n });
  st.exp = st.exp.slice(-300);
  await putState(env, chatId, st);
  const ym = cairoYMD().slice(0, 7);
  const tot = st.exp.filter((x) => x.d.startsWith(ym)).reduce((s, x) => s + x.a, 0);
  await sendMsg(env, chatId, `سجلت ✅ ${e.a} جنيه — ${e.c}${e.n ? " (" + e.n + ")" : ""}\nإجمالي الشهر لحد دلوقتي: ${Math.round(tot * 100) / 100} جنيه. الملخص: /expenses`);
}
async function handleExpenseText(env, chatId, st, text) {
  let e = null;
  try { e = parseExpJson(await complete(env, [{ role: "system", content: EXP_PROMPT }, { role: "user", content: text.slice(0, 300) }], { maxTokens: 120 })); } catch (x) { console.log("exp: " + x.message); }
  if (!e) { await sendMsg(env, chatId, "مقدرتش أحدد المبلغ. اكتبها كده: «صرفت 150 على غدا»"); return; }
  await saveExpense(env, chatId, st, e);
}
async function handleExpensePhoto(env, chatId, st, photo) {
  await typing(env, chatId);
  const bytes = await tgFileBytes(env, photo.file_id);
  let e = null;
  if (bytes && env.GEMINI_API_KEY) {
    let bin = ""; for (const b of bytes) bin += String.fromCharCode(b);
    const b64 = btoa(bin);
    for (const m of ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-flash-lite-latest"]) {
      try { e = parseExpJson(await geminiVision(env, m, b64, EXP_PROMPT + " المبلغ هو الإجمالي النهائي المطلوب دفعه في الإيصال أو الفاتورة.", "سجل المصروف ده")); break; } catch (x) { console.log("expv: " + x.message); }
    }
  }
  if (!e) { await sendMsg(env, chatId, "مقدرتش أقرا المبلغ من الصورة. اكتبه: «صرفت 150 على كذا»"); return; }
  await saveExpense(env, chatId, st, e);
}
async function showExpenses(env, chatId, st) {
  const cur = await getState(env, chatId);
  const all = cur.exp || [];
  const ym = cairoYMD().slice(0, 7);
  const mo = all.filter((x) => x.d.startsWith(ym));
  if (!mo.length) { await sendMsg(env, chatId, "لسه مفيش مصاريف متسجلة الشهر ده. اكتب «صرفت 150 على غدا» أو ابعت صورة إيصال ومعاها «سجل»."); return; }
  const by = {}; let tot = 0;
  for (const x of mo) { by[x.c] = (by[x.c] || 0) + x.a; tot += x.a; }
  const lines = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([c, v]) => `• ${c}: ${Math.round(v * 100) / 100}`);
  const days = new Date().getDate();
  await sendMsg(env, chatId, `مصاريف الشهر ده: ${Math.round(tot * 100) / 100} جنيه (${mo.length} عملية)\n${lines.join("\n")}\nمتوسط يومي: ${Math.round(tot / days)} جنيه\n\nآخر حاجة: ${mo[mo.length - 1].a} جنيه — ${mo[mo.length - 1].c}\nلمسح الكل: /clearexpenses`);
}

const CONTRACT_SYS = "انت إرث. المستخدم بعتلك عقد أو بنود (إيجار، شغل، تقسيط، اشتراك...). اقراه كله وراجعه لمصلحته بالعامية المصرية باختصار: 1) العقد ده إيه ومين الأطراف والمدة والمبلغ (لو مكتوبين). 2) البنود الخطيرة أو اللي في مصلحة الطرف التاني بس (غرامات، تجديد تلقائي، زيادة سنوية، فسخ من طرف واحد، ضمانات، شيكات/إيصالات أمانة، مسؤولية الصيانة). لكل بند: اقتبس معناه واشرح ليه خطر. 3) حاجات ناقصة المفروض تتكتب. 4) تنصحه يتفاوض على إيه. متستخدمش جداول ولا عناوين كبيرة، نقط قصيرة بس، والرد كله أقل من 250 كلمة. متخترعش بنود مش مكتوبة ولا تفسير لبند مش مفهوم، ولو حاجة مش واضحة قول كده. من غير مقدمات.";
async function handleContractText(env, chatId, st, text) {
  await typing(env, chatId);
  const reply = await complete(env, [{ role: "system", content: CONTRACT_SYS }, { role: "user", content: text.slice(0, 9000) }], { maxTokens: 1500 });
  pushH(st, { role: "user", content: "[عقد] " + text.slice(0, 200) }, { role: "assistant", content: reply });
  await putState(env, chatId, st);
  await sendLong(env, chatId, reply);
}
function jsonIn(t) { const m = (t || "").match(/[\[{][\s\S]*[\]}]/); if (!m) return null; try { return JSON.parse(m[0]); } catch { return null; } }
async function handleReplyDraft(env, chatId, st, text) {
  await typing(env, chatId);
  const out = await complete(env, [{ role: "system", content: "انت إرث، مساعد شخصي مصري. المستخدم حوّلك رسالة وصلتله. اعمل: السطر الأول «الرسالة بتقول:» وبعدها معناها بالعامية المصرية في جملة أو اتنين (لو الرسالة أصلاً بالعربي المصري لخصها بس). بعدين «ردّ مقترح:» وبعده رد جاهز ينسخه ويبعته، بنفس لغة الرسالة الأصلية (ولو عربي فبعامية مهذبة)، قصير ومهذب. لو الرد الإنجليزي/الأجنبي، اكتب تحته سطر «بالمصري:» بمعناه. لو الرسالة فيها سؤال محتاج قرار من المستخدم (موافقة، فلوس، ميعاد)، خلي الرد محايد ومتلتزمش بحاجة بالنيابة عنه، ونبهه في سطر لو لازم. من غير مقدمات." }, { role: "user", content: text.slice(0, 3000) }], { maxTokens: 700 });
  await sendLong(env, chatId, out);
}
async function wikiText(topic) {
  for (const lang of /[a-z]/i.test(topic) ? ["en", "ar"] : ["ar"]) {
    try {
      const u = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=${encodeURIComponent(topic)}&gsrlimit=1&prop=extracts&explaintext=1&exchars=4500&redirects=1`;
      const r = await fetch(u, { headers: { "User-Agent": "ErthBot/1.0" }, signal: AbortSignal.timeout(8000) });
      const j = await r.json();
      const p = Object.values(j?.query?.pages || {})[0];
      if (globalThis.__dbg) globalThis.__dbg.push(lang + ":" + r.status + ":" + (p ? p.title + ":" + (p.extract || "").length : "nopage"));
      if (p && p.extract && p.extract.length > 400) { if (globalThis.__dbg) globalThis.__dbg.push(p.title); return p.extract; }
    } catch (e) { console.log("wiki: " + e.message); if (globalThis.__dbg) globalThis.__dbg.push(lang + " ERR " + e.message); }
  }
  return "";
}
async function handleQuiz(env, chatId, st, topic) {
  await typing(env, chatId);
  if (topic.length < 150) { globalThis.__dbg = []; const w = await wikiText(topic); if (env.__cap) env.__cap.push({ method: "DBG", body: { text: "WIKI " + JSON.stringify(globalThis.__dbg) + " q=" + topic } }); if (w) topic = `الموضوع: ${topic}\nالنص (اعتمد عليه بس):\n${w}`; }
  let qs = [];
  const sys = 'اعمل 5 أسئلة اختيار من متعدد بالعربي (أو بلغة المادة لو إنجليزي) من الموضوع أو النص اللي هيتبعتلك. اعتمد على النص لو موجود ومتخترعش معلومات غلط. لازم 5 أسئلة بالظبط، كل سؤال له 4 اختيارات بالظبط. رد JSON array بس: [{"q":"السؤال (أقل من 250 حرف)","o":["اختيار","اختيار","اختيار","اختيار"],"a":رقم الإجابة الصح من 0 لـ 3,"e":"تفسير قصير أقل من 180 حرف"}]. كل اختيار أقل من 90 حرف.';
  for (let k = 0; k < 3 && qs.length < 4; k++) {
    try {
      const out = await complete(env, [{ role: "system", content: sys }, { role: "user", content: topic.slice(0, 6000) }], { maxTokens: 2200 });
      if (env.__cap) env.__cap.push({ method: "DBG", body: { text: out.slice(0, 400) } });
      let a = jsonIn(out);
      if (!Array.isArray(a)) a = (out.match(/\{[^{}]*\[[^\]]*\][^{}]*\}/g) || []).map((z) => { try { return JSON.parse(z); } catch { return null; } }).filter(Boolean);
      if (!a.length) { console.log("quiz parse fail"); continue; }
      a = a.map((x) => x && { ...x, o: Array.isArray(x.o) ? x.o.slice(0, 4) : null, a: Number(x.a) }).filter((x) => x && x.q && x.o && x.o.length >= 2 && Number.isInteger(x.a) && x.a >= 0 && x.a < x.o.length).slice(0, 5);
      if (a.length > qs.length) qs = a;
    } catch (e) { console.log("quiz: " + e.message); }
  }
  if (!qs.length) { await sendMsg(env, chatId, "معرفتش أطلع أسئلة من ده. قولي الموضوع بشكل أوضح أو ابعت النص اللي بتذاكره."); return; }
  await sendMsg(env, chatId, `جاهز؟ ${qs.length} أسئلة، اختار الإجابة وهتعرف صح ولا غلط على طول 👇`);
  for (const x of qs) {
    await tg(env, "sendPoll", { chat_id: chatId, question: String(x.q).slice(0, 290), options: x.o.map((o) => String(o).slice(0, 95)), type: "quiz", correct_option_id: x.a, is_anonymous: false, explanation: String(x.e || "").slice(0, 190) || undefined });
  }
}

const LISTING_SYS = "انت إرث، مساعد سمسار عقارات مصري شاطر. المستخدم هيديك بيانات وحدة عقارية. اكتب إعلانين بالعامية المصرية المهذبة والجذابة: (1) بوست كامل مناسب لفيسبوك وواتساب (عنوان قوي، مميزات في نقط قصيرة بإيموجي معتدلة، السعر والموقع، ودعوة للتواصل). (2) نسخة قصيرة من 3 سطور للواتساب. استخدم المعلومات اللي اتقالت بس، متخترعش أي ميزة أو سعر أو مساحة أو رقم تليفون مش مذكور، وممنوع أي صفة مش مذكورة صراحة (زي واسع أو مميز أو قلب المنطقة أو جاهز للسكن). افصل بين الإعلانين بسطر فيه 〰️〰️〰️ بس. لا تكتب أي placeholder بين أقواس مربعة؛ لو رقم التواصل مش موجود اكتب «للتواصل رسالة خاصة». لو حاجة مهمة ناقصة (السعر، المساحة، الموقع، رقم التواصل) اكتب في آخر سطر منفصل «ناقص:» وسمّيها. من غير مقدمات.";
async function handleListing(env, chatId, st, text) {
  await typing(env, chatId);
  const out = await complete(env, [{ role: "system", content: LISTING_SYS }, { role: "user", content: text.slice(0, 1500) }], { maxTokens: 1200 });
  await sendLong(env, chatId, out);
}
const CRM_CLIENT_P = 'استخرج بيانات عميل عقاري من الرسالة. رد JSON بس: {"name":"الاسم","phone":"الرقم لو مذكور وإلا فاضي","need":"عايز إيه (نوع الوحدة، المنطقة، الميزانية) باختصار","notes":"معلومات إضافية عن العميل غير المذكورة في باقي الحقول، أو فاضي (متكررش كلمة الأمر زي ضيف أو عميل جديد)","follow_minutes":رقم دقايق من دلوقتي لحد المتابعة لو اتذكر ميعاد (وإلا 0)}. متخترعش بيانات.';
const CRM_DEAL_P = 'استخرج صفقة عقارية من الرسالة. رد JSON بس: {"client":"اسم العميل أو الوحدة","what":"الوحدة والمنطقة باختصار","value":قيمة الصفقة بالجنيه كرقم,"pct":نسبة العمولة % كرقم لو مذكورة وإلا 0,"fee":عمولة بمبلغ ثابت كرقم لو مذكورة وإلا 0,"status":"open أو won أو lost"}. لو مفيش قيمة واضحة خلي value = 0. متخترعش أرقام.';
const fmtN = (n) => new Intl.NumberFormat("en-US").format(Math.round(n));
async function crmClient(env, chatId, st, text) {
  let j = null;
  for (let k = 0; k < 3 && !(j && j.name); k++) { try { j = jsonIn(await complete(env, [{ role: "system", content: CRM_CLIENT_P + "\nالوقت دلوقتي: " + cairoNow() }, { role: "user", content: text.slice(0, 500) }], { maxTokens: 300 })); } catch {} }
  if (!j || !j.name) { await sendMsg(env, chatId, "مقدرتش أحدد اسم العميل. اكتب كده: «عميل جديد: أحمد 0100... عايز شقة 3 غرف في التجمع ميزانية 3 مليون»"); return; }
  const cur = await getState(env, chatId);
  st.crm = cur.crm || st.crm || { c: [], d: [] };
  st.crm.c = st.crm.c.filter((x) => x.n !== j.name);
  st.crm.c.push({ n: String(j.name).slice(0, 40), ph: String(j.phone || "").slice(0, 20), need: String(j.need || "").slice(0, 200), note: String(j.notes || "").slice(0, 200), t: Date.now(), lu: Date.now(), s: "new" });
  st.crm.c = st.crm.c.slice(-200);
  await putState(env, chatId, st);
  let fu = "";
  const m = Math.round(Number(j.follow_minutes));
  if (m >= 1 && m <= 60 * 24 * 90) {
    const at = Date.now() + m * 60000;
    await chatStub(env, chatId).fetch("https://do/remind/add", { method: "POST", body: JSON.stringify({ at, chat: chatId, text: `متابعة العميل ${j.name}${j.need ? " (" + String(j.need).slice(0, 60) + ")" : ""}` }) }).catch(() => {});
    fu = `\n⏰ هفكرك بمتابعته ${whenText(at)}`;
    const cc = st.crm.c.find((x) => x.n === String(j.name).slice(0, 40)); if (cc) { cc.fu = at; await putState(env, chatId, st); }
  }
  await chatStub(env, chatId).fetch("https://do/crmn/set", { method: "POST", body: JSON.stringify({ chat: chatId }) }).catch(() => {});
  await sendMsg(env, chatId, `سجلت العميل ✅ ${j.name}${j.phone ? " · " + j.phone : ""}${j.need ? "\n" + j.need : ""}${fu}\nكل عملائك: /clients · المتابعات: /followups`);
}
const CRM_UPD_P = 'المستخدم سمسار عقارات بيحدّث عميل متسجل عنده. رد JSON بس: {"name":"اسم العميل زي ما اتقال","action":"contacted لو كلّمه أو قابله|followup لو عايز متابعة في ميعاد|note لو ملاحظة بس|status لو غيّر حالته|delete لو عايز يحذفه","note":"الملاحظة أو نتيجة التواصل باختصار أو فاضي","follow_minutes":رقم دقايق من دلوقتي للمتابعة الجاية لو اتذكر ميعاد وإلا 0,"status":"hot لو جاد|closed لو خلص أو مش مهتم|new وإلا فاضي"}. متخترعش بيانات.';
function crmFind(list, name) {
  const n = String(name || "").trim(); if (!n) return null;
  return list.find((x) => x.n === n) || list.find((x) => x.n.includes(n) || n.includes(x.n)) || list.find((x) => x.n.split(/\s+/)[0] === n.split(/\s+/)[0]) || null;
}
async function crmUpdate(env, chatId, st, text) {
  let j = null;
  for (let k = 0; k < 3 && !(j && j.name && j.action); k++) { try { j = jsonIn(await complete(env, [{ role: "system", content: CRM_UPD_P + "\nالوقت دلوقتي: " + cairoNow() }, { role: "user", content: text.slice(0, 400) }], { maxTokens: 250 })); } catch {} }
  const cur = await getState(env, chatId);
  st.crm = cur.crm || st.crm || { c: [], d: [] };
  if (!j || !j.name) { await sendMsg(env, chatId, "مفهمتش اسم العميل. جرب: «كلمت أحمد وطلب يعاين الخميس» أو «تابع أحمد بعد 3 أيام»."); return; }
  const c = crmFind(st.crm.c, j.name);
  if (!c) { await sendMsg(env, chatId, `مفيش عميل اسمه «${j.name}» عندي.` + (st.crm.c.length ? "\nعملاءك: " + st.crm.c.slice(-8).map((x) => x.n).join("، ") : "") + "\nسجله الأول: «عميل جديد: ...»"); return; }
  if (j.action === "delete") { st.crm.c = st.crm.c.filter((x) => x !== c); await putState(env, chatId, st); await sendMsg(env, chatId, `مسحت العميل ${c.n} ✅`); return; }
  const note = String(j.note || "").trim().slice(0, 160);
  if (note) { const d = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", day: "numeric", month: "numeric" }).format(new Date()); c.note = ((c.note ? c.note + " | " : "") + d + ": " + note).slice(-400); }
  if (j.action === "contacted" || j.action === "followup") c.lu = Date.now();
  if (["hot", "closed", "new"].includes(j.status) && (j.action === "status" || j.status === "closed" || j.status === "hot")) c.s = j.status;
  let extra = "";
  const m = Math.round(Number(j.follow_minutes));
  if (m >= 1 && m <= 60 * 24 * 180 && c.s !== "closed") {
    const at = Date.now() + m * 60000;
    const rtxt = `متابعة العميل ${c.n}${c.need ? " (" + c.need.slice(0, 60) + ")" : ""}`;
    if (c.fu) await chatStub(env, chatId).fetch("https://do/remind/del", { method: "POST", body: JSON.stringify({ at: c.fu, text: rtxt }) }).catch(() => {});
    const r = await chatStub(env, chatId).fetch("https://do/remind/add", { method: "POST", body: JSON.stringify({ at, chat: chatId, text: `متابعة العميل ${c.n}${c.need ? " (" + c.need.slice(0, 60) + ")" : ""}` }) }).then((x) => x.json()).catch(() => ({ error: "x" }));
    if (r.error) extra = "\n⚠️ مقدرتش أسجل تذكير المتابعة (عندك 20 تذكير شغالين)."; else { c.fu = at; extra = `\n⏰ هفكرك بمتابعته ${whenText(at)}`; }
  }
  await putState(env, chatId, st);
  await chatStub(env, chatId).fetch("https://do/crmn/set", { method: "POST", body: JSON.stringify({ chat: chatId }) }).catch(() => {});
  await sendMsg(env, chatId, `حدّثت ${c.n} ✅${j.action === "contacted" ? " (آخر تواصل: النهاردة)" : ""}${c.s === "closed" ? " · الحالة: مقفول" : c.s === "hot" ? " · الحالة: جاد 🔥" : ""}${note ? "\n📝 " + note : ""}${extra}`);
}
async function showFollowups(env, chatId, st) {
  const c = ((await getState(env, chatId)).crm || { c: [] }).c.filter((x) => x.s !== "closed");
  const now = Date.now();
  const days = (t) => Math.floor((now - t) / 86400e3);
  const up = c.filter((x) => x.fu && x.fu > now).sort((a, b) => a.fu - b.fu);
  const stale = c.filter((x) => now - (x.lu || x.t || 0) > 7 * 86400e3 && !(x.fu && x.fu > now)).sort((a, b) => (a.lu || a.t || 0) - (b.lu || b.t || 0));
  if (!c.length) { await sendMsg(env, chatId, "مفيش عملاء متسجلين. اكتب «عميل جديد: ...»."); return; }
  let txt = "📋 متابعات عملائك\n";
  txt += up.length ? "\n⏰ جاية:\n" + up.slice(0, 10).map((x) => `• ${x.n} · ${whenText(x.fu)}`).join("\n") : "\n⏰ مفيش متابعات مجدولة.";
  txt += stale.length ? "\n\n⚠️ بقالهم أكتر من أسبوع من غير تواصل:\n" + stale.slice(0, 10).map((x) => `• ${x.n}${x.ph ? " · " + x.ph : ""} (${days(x.lu || x.t || 0)} يوم)`).join("\n") : "\n\n✅ مفيش عميل متأخر.";
  await sendLong(env, chatId, txt);
}
async function crmDeal(env, chatId, st, text) {
  let j = null;
  for (let k = 0; k < 3 && !(j && Number(j.value) > 0); k++) { try { j = jsonIn(await complete(env, [{ role: "system", content: CRM_DEAL_P }, { role: "user", content: text.slice(0, 500) }], { maxTokens: 300 })); } catch {} }
  const v = Number(j && j.value);
  if (!j || !(v > 0)) { await sendMsg(env, chatId, "مقدرتش أحدد قيمة الصفقة. اكتب كده: «صفقة: شقة التجمع للعميل أحمد بـ 3 مليون عمولة 2.5%»"); return; }
  const cur = await getState(env, chatId);
  st.crm = cur.crm || st.crm || { c: [], d: [] };
  const comm = Number(j.fee) > 0 ? Number(j.fee) : v * (Number(j.pct) || 0) / 100;
  const d = { id: "d" + Date.now().toString(36).slice(-5), who: String(j.client || "").slice(0, 40), what: String(j.what || "").slice(0, 60), v, comm: Math.round(comm), st: ["won", "lost"].includes(j.status) ? j.status : "open", t: Date.now() };
  st.crm.d.push(d); st.crm.d = st.crm.d.slice(-200);
  await putState(env, chatId, st);
  await sendMsg(env, chatId, `سجلت الصفقة ✅ ${d.what || d.who} · ${fmtN(v)} جنيه${comm ? " · عمولة " + fmtN(comm) : ""}\nمتابعتها: /deals`);
}
async function showClients(env, chatId, st) {
  const c = ((await getState(env, chatId)).crm || { c: [] }).c;
  if (!c.length) { await sendMsg(env, chatId, "مفيش عملاء متسجلين. اكتب «عميل جديد: أحمد 0100... عايز شقة 3 غرف في التجمع ميزانية 3 مليون وكلمه بكرة»."); return; }
  await sendLong(env, chatId, "👥 عملاءك (" + c.length + "):\n\n" + c.slice().reverse().slice(0, 25).map((x) => `• ${x.n}${x.s === "hot" ? " 🔥" : x.s === "closed" ? " ✔️" : ""}${x.ph ? " · " + x.ph : ""}${x.need ? "\n   " + x.need : ""}${x.note ? "\n   📝 " + x.note : ""}\n   آخر تواصل: ${Math.floor((Date.now() - (x.lu || x.t || Date.now())) / 86400e3) === 0 ? "النهاردة" : "من " + Math.floor((Date.now() - (x.lu || x.t || Date.now())) / 86400e3) + " يوم"}${x.fu && x.fu > Date.now() ? " · متابعة " + whenText(x.fu) : ""}`).join("\n"));
}
async function showDeals(env, chatId, st) {
  const d = ((await getState(env, chatId)).crm || { d: [] }).d;
  if (!d.length) { await sendMsg(env, chatId, "مفيش صفقات متسجلة. اكتب «صفقة: شقة التجمع للعميل أحمد بـ 3 مليون عمولة 2.5%»."); return; }
  const sum = (arr, k) => arr.reduce((a, x) => a + (x[k] || 0), 0);
  const won = d.filter((x) => x.st === "won"), open = d.filter((x) => x.st === "open");
  let txt = `💼 صفقاتك\n✅ اتقفلت: ${won.length} · عمولات ${fmtN(sum(won, "comm"))} جنيه\n⏳ مفتوحة: ${open.length} · عمولة متوقعة ${fmtN(sum(open, "comm"))} جنيه\n`;
  if (open.length) txt += "\nالمفتوحة:\n" + open.map((x) => `• ${x.what || x.who} · ${fmtN(x.v)}${x.comm ? " · عمولة " + fmtN(x.comm) : ""}`).join("\n");
  const rows = open.slice(0, 8).map((x) => [{ text: "✅ " + (x.what || x.who).slice(0, 18), callback_data: "m:cw:" + x.id }, { text: "❌", callback_data: "m:cx:" + x.id }]);
  await sendMsg(env, chatId, txt, rows.length ? { inline_keyboard: rows } : undefined);
}
async function handleVision(env, chatId, st, photo, caption, sysOverride) {
  await typing(env, chatId);
  const bytes = await tgFileBytes(env, photo.file_id);
  if (!bytes) { await sendMsg(env, chatId, "مش قادر أفتح الصورة، جرب تاني."); return; }
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = btoa(bin);
  const docMode = !caption || /(اشرح|لخص|فاتور|عقد|ايه ده|إيه ده|يعني ايه|يعني إيه|مكتوب|اقرا|اقرأ|ترجم|مطلوب)/.test(caption);
  const prompt = caption || "اشرحلي الصورة دي";
  const system = (sysOverride || (docMode ? VISION_DOC_SYS : systemFor(st))) + "\nالتاريخ النهاردة: " + cairoNow();
  let reply = null;
  if (env.GEMINI_API_KEY) {
    for (const m of ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3-flash-preview"]) {
      try { reply = await geminiVision(env, m, b64, system, prompt); break; } catch (e) { console.log("vision: " + e.message); }
    }
  }
  if (!reply) {
    try {
      reply = await orChat(env, [{ role: "system", content: system }, { role: "user", content: [{ type: "image_url", image_url: { url: `data:image/jpeg;base64,${b64}` } }, { type: "text", text: prompt }] }], VISION_MODELS);
    } catch (e) { console.log("vision or: " + e.message); }
  }
  if (!reply) { await sendMsg(env, chatId, "مش قادر أقرا الصورة دلوقتي، جرب كمان شوية 🙏"); return; }
  pushH(st, { role: "user", content: `[صورة] ${caption || ""}` }, { role: "assistant", content: reply });
  await putState(env, chatId, st);
  await sendLong(env, chatId, reply);
}

// ----------------------------------------------------------------- per-chat ordering
const CHAT_LOCKS = new Map();
function localLock(id, fn) {
  const prev = CHAT_LOCKS.get(id) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  CHAT_LOCKS.set(id, next);
  next.finally(() => { if (CHAT_LOCKS.get(id) === next) CHAT_LOCKS.delete(id); }).catch(() => {});
  return next;
}
async function withChatLock(env, id, fn) {
  if (!env.CHAT) return localLock(id, fn);
  let token = null;
  const stub = chatStub(env, id);
  try {
    const r = await Promise.race([stub.fetch("https://do/acquire"), new Promise((_, rej) => setTimeout(() => rej(new Error("lock wait")), 40000))]);
    token = (await r.json()).token;
  } catch (e) { console.log("lock: " + e.message); }
  try { return await fn(); }
  finally { if (token) { try { await stub.fetch("https://do/release", { method: "POST", body: JSON.stringify({ token }) }); } catch {} } }
}

// ----------------------------------------------------------------- voice

async function groqStt(env, bytes, ext) {
  const fd = new FormData();
  ext = ext || "ogg";
  fd.append("file", new Blob([bytes], { type: "audio/" + ext }), "voice." + ext);
  fd.append("model", "whisper-large-v3");
  fd.append("language", "ar");
  fd.append("temperature", "0");
  const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` }, body: fd });
  if (!r.ok) throw new Error(`groq stt ${r.status}`);
  const j = await r.json();
  return (j.text || "").trim();
}

async function transcribe(env, bytes, lang, ext) {
  if (env.GROQ_API_KEY && lang !== "cf") {
    try { const t = await groqStt(env, bytes, ext); if (t) return t; } catch (e) { console.log("stt groq: " + e.message); }
  }
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = btoa(bin);
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai/run/${WHISPER}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ audio: b64, language: lang === "none" ? undefined : (!lang || lang === "cf" ? "ar" : lang) }),
  });
  if (!r.ok) throw new Error(`whisper ${r.status}`);
  const j = await r.json();
  return (j?.result?.text || "").trim();
}

function wavWrap(pcm, rate) {
  const h = new ArrayBuffer(44), v = new DataView(h);
  const w = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + pcm.length, true); w(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length); out.set(new Uint8Array(h), 0); out.set(pcm, 44);
  return out;
}

function spokenText(t) {
  return String(t || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[*_`#>~|\[\]]/g, " ")
    .replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, " ")
    .replace(/\s+/g, " ").trim();
}

function ttsChunks(text, max) {
  const parts = text.split(/(?<=[.!?؟…\n])\s+/);
  const out = []; let cur = "";
  for (const p of parts) {
    if (cur && (cur + " " + p).length > max) { out.push(cur); cur = p; } else cur = cur ? cur + " " + p : p;
  }
  if (cur) out.push(cur);
  const fin = [];
  for (const c of out) { if (c.length <= max * 1.5) fin.push(c); else for (let i = 0; i < c.length; i += max) fin.push(c.slice(i, i + max)); }
  return fin;
}

const TTS_VOICES = { f: "Kore", m: "Achird" };
const TTS_DAILY = 10;
function ttsKeys(env) { const ks = []; for (const n of ["GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3", "GEMINI_API_KEY_4", "GEMINI_API_KEY_5", "GEMINI_API_KEY_6", "GEMINI_API_KEY_7", "GEMINI_API_KEY_8"]) if (env[n]) ks.push([n, env[n]]); return ks; }
async function ttsLeft(env) {
  const day = cairoYMD(); let left = 0; const ks = ttsKeys(env);
  for (const [n] of ks) { const x = await env.BOT_STATE.get("ttsx:" + day + ":" + n); if (x) continue; const u = Number(await env.BOT_STATE.get("ttsu:" + day + ":" + n)) || 0; left += Math.max(0, TTS_DAILY - u); }
  return { left, keys: ks.length };
}
async function geminiPcm(env, text, voice) {
  const day = cairoYMD(); const ks = ttsKeys(env); const cand = [];
  for (const [n, k] of ks) { const x = await env.BOT_STATE.get("ttsx:" + day + ":" + n); if (x) continue; const u = Number(await env.BOT_STATE.get("ttsu:" + day + ":" + n)) || 0; cand.push({ n, k, u }); }
  cand.sort((a, b) => a.u - b.u);
  for (const c of cand) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${c.k}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contents: [{ parts: [{ text: "قولها بصوت مصري طبيعي ودافي وهادي: " + text }] }], generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } }) });
      if (r.status === 429) { await env.BOT_STATE.put("ttsx:" + day + ":" + c.n, "1", { expirationTtl: 86400 }); continue; }
      if (!r.ok) { console.log("gemini tts " + r.status); continue; }
      const j = await r.json(); const b64 = j?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data; if (!b64) continue;
      await env.BOT_STATE.put("ttsu:" + day + ":" + c.n, String(c.u + 1), { expirationTtl: 86400 });
      const bin = atob(b64); const pcm = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) pcm[i] = bin.charCodeAt(i);
      return pcm;
    } catch (e) { console.log("gemini tts: " + e.message); }
  }
  return null;
}
async function sha1hex(t) { const d = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(t)); return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join(""); }
const SI=[0x6A09E667n,0xBB67AE85n,0x3C6EF372n,0xA54FF53An,0x510E527Fn,0x9B05688Cn,0x1F83D9ABn,0x5BE0CD19n],SS=[0xFD9FBEA2n,0x91243CE7n,0xBE499094n,0xCD2E1E0An,0x6C006F49n,0x4BD35ABn,0xFEB0A7E4n,0x3EFFBD2n],SSCH=[0xEB24BF9En,0x1558691Fn,0xA0C09EE2n,0xCFA32BAn,0xA622EE8Cn,0xD1DD9491n,0xC0DD25A0n,0xF9E70AB6n,0xF0C31573n,0x7058CE4En,0x7188E606n,0xE5AB33n,0xD258B060n,0x72766564n],SRC=[0x428A2F98n,0x71374491n,0xB5C0FBCFn,0xE9B5DBA5n,0x3956C25Bn,0x59F111F1n,0x923F82A4n,0xAB1C5ED5n,0xD807AA98n,0x12835B01n,0x243185BEn,0x550C7DC3n,0x72BE5D74n,0x80DEB1FEn,0x9BDC06A7n,0xC19BF174n,0xE49B69C1n,0xEFBE4786n,0xFC19DC6n,0x240CA1CCn,0x2DE92C6Fn,0x4A7484AAn,0x5CB0A9DCn,0x76F988DAn,0x983E5152n,0xA831C66Dn,0xB00327C8n,0xBF597FC7n,0xC6E00BF3n,0xD5A79147n,0x6CA6351n,0x14292967n,0x27B70A85n,0x2E1B2138n,0x4D2C6DFCn,0x53380D13n,0x650A7354n,0x766A0ABBn,0x81C2C92En,0x92722C85n,0xA2BFE8A1n,0xA81A664Bn,0xC24B8B70n,0xC76C51A3n,0xD192E819n,0xD6990624n,0xF40E3585n,0x106AA070n,0x19A4C116n,0x1E376C08n,0x2748774Cn,0x34B0BCB5n,0x391C0CB3n,0x4ED8AA4An,0x5B9CCA4Fn,0x682E6FF3n,0x748F82EEn,0x78A5636Fn,0x84C87814n,0x8CC70208n,0x90BEFFFAn,0xA4506CEBn,0xBEF9A3F7n,0xC67178F2n],SADJ=0xC9DC06A7n,S0A=0x059C0B80n,S1A=0x000B92C0n,CS=[[0xE82E91B1n,0xB32700D0n],[0x44DE24C6n,0x88DFF51Dn],[0x3BEB65BCn,0x29514038n],[0xC89C5933n,0xB328CBDFn],[0x8D1EC211n,0xD405B4D5n],[0x314EF5D5n,0x26E55F3Cn],[0xE92491B1n,0x607801C6n],[0xF0A5B9D5n,0x82B2C1FBn],[0x6064CF3n,0xFA51A3DAn],[0xDA79FA60n,0x207CC464n],[0xBED20560n,0x3C3C74F3n],[0x89F9C9F8n,0xD2D14B61n],[0x35FA38C6n,0xBB04A2C1n],[0xCB49E3C6n,0xC5626167n]],CF=0x82893933n,CA0=0xF2F90B1An,CA1=0x0B1A0000n;
const M=0xFFFFFFFFn;
const rol16=v=>{v&=M;return((v<<16n)|(v>>16n))&M};
const rotr=(x,n)=>((x>>n)|(x<<(32n-n)))&M;
const sg0=v=>((v>>7n)^(v<<25n)^(v>>18n)^(v<<14n)^(v>>3n))&M;
const sg1=v=>((v>>17n)^(v<<15n)^(v>>19n)^(v<<13n)^(v>>10n))&M;
function expand(w,first){for(let i=first;i<64;i++){const x=w[i-2],y=w[i-15];const a=(x>>17n)^(x<<15n)^(x>>19n)^(x<<13n)^(x>>10n);const b=(y>>7n)^(y<<25n)^(y>>18n)^(y<<14n)^(y>>3n);w.push((a+w[i-7]+b+w[i-16])&M)}}
function rounds(st,w,first){let[a,b,c,d,e,f,g,h]=st;const K=first===14?SRC.map((k,i)=>i===14?SADJ:k):SRC;for(let i=first;i<64;i++){const t1=(h+(rotr(e,6n)^rotr(e,11n)^rotr(e,25n))+(g^(e&(f^g)))+K[i]+w[i])&M;const t2=((rotr(a,2n)^rotr(a,13n)^rotr(a,22n))+((a&b)|(c&(a|b))))&M;h=g;g=f;f=e;e=(d+t1)&M;d=c;c=b;b=a;a=(t1+t2)&M}return[a,b,c,d,e,f,g,h]}
function be(bytes,o,n){let v=0n;for(let i=0;i<n;i++)v=(v<<8n)|BigInt(bytes[o+i]);return v}
function sinit(d7){const w=new Array(14).fill(0n);w.push(be(d7,0,3));w.push(be(d7,3,4));
for(let i=16;i<30;i++){let v=SSCH[i-16];if(i-2>=14)v+=(i===16?(sg1(w[i-2])^S1A):sg1(w[i-2]));if(i-7>=14)v+=w[i-7];if(i-15>=14)v+=(i===29?(sg0(w[i-15])^S0A):sg0(w[i-15]));w.push(v&M)}
w.push((sg1(w[28])+w[23]+sg0(w[15])+w[14]+SADJ-SRC[14])&M);expand(w,31);
const wk=rounds(SS,w,14);return SI.map((x,i)=>(x+wk[i])&M)}
function sdigest(data){const length=57+data.length;const rest=Array.from(data.slice(7));rest.push(0x80);const pad=((55-length)%64+64)%64;for(let i=0;i<pad;i++)rest.push(0);let bits=BigInt(length*8);for(let i=7;i>=0;i--)rest.push(Number((bits>>BigInt(i*8))&0xFFn));
let st=sinit(data.slice(0,7));for(let o=0;o<rest.length;o+=64){const w=[];for(let i=0;i<16;i++)w.push(be(rest,o+i*4,4));expand(w,16);const wk=rounds(st,w,0);st=st.map((x,i)=>(x+wk[i])&M)}
const out=[];for(const x of st)for(let i=3;i>=0;i--)out.push(Number((x>>BigInt(i*8))&0xFFn));return out}
function words(data){const p=Array.from(data);while(p.length%4)p.push(0);const w=[];for(let i=0;i<p.length;i+=4)w.push(BigInt(p[i])|(BigInt(p[i+1])<<8n)|(BigInt(p[i+2])<<16n)|(BigInt(p[i+3])<<24n));if(w.length%2)w.push(0n);return w}
function cs64(data,dg){let ka=(BigInt(dg[0])|(BigInt(dg[1])<<8n)|(BigInt(dg[2])<<16n)|(BigInt(dg[3])<<24n))|1n;let kb=(BigInt(dg[4])|(BigInt(dg[5])<<8n)|(BigInt(dg[6])<<16n)|(BigInt(dg[7])<<24n))|1n;
const fa=(ka*CF)&M,fb=(kb*CF)&M;const terms=CS.map((c,i)=>(c[0]*(i%2?fb:fa))&M);const offs=CS.map(c=>c[1]);
const ws=words([0,...data]);ws.forEach((word,i)=>{let term=word*(i%2===0?ka:kb);let off=rol16(word)*(i%2===0?0xEF0569FBn:0xC31713DBn);if(i===0){term+=CA0*fa;off+=CA1}terms.push(term&M);offs.push(off&M)});
let swa=0n,swl=0n,state=0n,acc=0n;
for(let i=0;i<terms.length;i+=2){const x=terms[i],y=terms[i+1];let t=rol16((offs[i]+x)&M);let q=(t*0x76F50F34n)&M;swa+=((rol16(q)*0xC3EFEA97n+q)&M);t=rol16((offs[i+1]+y)&M);q=(t*0x1881CE3Cn)&M;swl=(rol16(q)*0x35BD1EC9n+q)&M;swa=(swa+swl)&M;
state=(state*ka+x)&M;state=(rol16(state)*0xCF98B111n)&M;state=(rol16(state)*0x87085B9Fn)&M;state=(rol16(state)*0x12CEB96Dn)&M;state=(rol16(state)*0x257E1D83n)&M;acc+=state;
t=(state*kb+y)&M;t=(rol16(t)*0xA27416F5n)&M;t=(rol16(t)*0xD38396FFn)&M;state=(rol16((rol16(t)*0x7C932B89n)&M)*0xBFA49F69n)&M;acc=(acc+state)&M}
return[swl^state,swa^acc]}
function hex(b){return b.map(x=>x.toString(16).padStart(2,'0')).join('').toUpperCase()}
function le32(v){const o=[];for(let i=0;i<4;i++)o.push(Number((v>>BigInt(i*8))&0xFFn));return o}
function gec(unix){let t=BigInt(Math.floor(unix))+11644473600n;t-=t%300n;t*=10000000n;const s=Array.from(new TextEncoder().encode(t.toString()+"6A5AA1D4EAFF4E9FB37E23D68491D6F4"));const dg=sdigest(s);const[x,y]=cs64(s,dg);return hex([...le32(x),...le32(y)])+"-"+hex(dg)}

const EDGE_TOK = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
function edgeDate() { return new Date().toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, "$1 $3 $2 $4 $5 GMT+0000 (Coordinated Universal Time)"); }
function hex16() { const a = new Uint8Array(16); crypto.getRandomValues(a); return [...a].map((x) => x.toString(16).padStart(2, "0")).join(""); }
async function edgeTts(env, text, g) {
  const vs = g === "m" ? ["ar-EG-ShakirNeural", "ar-SA-HamedNeural", "ar-AE-HamdanNeural"] : ["ar-EG-SalmaNeural", "ar-SA-ZariyahNeural", "ar-AE-FatimaNeural"];
  const bad = []; for (const v of vs) bad.push(await env.BOT_STATE.get("edgebad:" + v));
  const order = vs.filter((v, i) => !bad[i]).concat(vs.filter((v, i) => bad[i]));
  for (let round = 0; round < 2; round++) for (const v of order) {
    try { return await edgeTts1(env, text, v); } catch (e) { try { await env.BOT_STATE.put("edgebad:" + v, "1", { expirationTtl: 300 }); } catch {} }
  }
  throw new Error("edge failed");
}
async function edgeTts1(env, text, g) {
  const voice = /^ar-[A-Z]{2}-\w+Neural$/.test(g) ? g : g === "m" ? "ar-EG-ShakirNeural" : "ar-EG-SalmaNeural";
  const esc = String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  const url = `https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${EDGE_TOK}&ConnectionId=${hex16()}&Sec-MS-GEC=${gec(Date.now() / 1000)}&Sec-MS-GEC-Version=2-143.0.3650.75`;
  const r = await fetch(url, { headers: { Upgrade: "websocket", Origin: "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold", "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0", Cookie: "muid=" + hex16().toUpperCase() + ";", Pragma: "no-cache", "Cache-Control": "no-cache" } });
  const ws = r.webSocket; if (!ws) throw new Error("edge ws " + r.status);
  ws.accept();
  return await new Promise((resolve, reject) => {
    const parts = []; let done = false;
    const fin = (ok, err) => { if (done) return; done = true; try { ws.close(); } catch {} clearTimeout(tm); if (ok && parts.length) { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } resolve(o); } else reject(new Error(err || "edge empty")); };
    const tm = setTimeout(() => fin(false, "edge timeout"), 9000);
    ws.addEventListener("message", (ev) => {
      const d = ev.data;
      if (typeof d === "string") { if (/Path:turn\.end/.test(d)) fin(true); return; }
      const u = new Uint8Array(d); if (u.length < 2) return; const hl = (u[0] << 8) | u[1]; if (hl > u.length) return;
      const head = new TextDecoder().decode(u.slice(2, 2 + hl)); if (/Path:audio/.test(head)) parts.push(u.slice(2 + hl));
    });
    ws.addEventListener("error", () => fin(false, "edge error")); ws.addEventListener("close", () => fin(true));
    const ts = edgeDate();
    ws.send(`X-Timestamp:${ts}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n`);
    ws.send(`X-RequestId:${hex16()}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${ts}Z\r\nPath:ssml\r\n\r\n<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='ar-EG'><voice name='${voice}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>${esc}</prosody></voice></speak>`);
  });
}
// split into <=420-char chunks on sentence ends (max 5 chunks) so long replies are spoken in full
function ttsSplit(clean, max = 420, maxN = 5) {
  const sents = clean.match(/[^.!؟?؛\n]+[.!؟?؛]*\s*/g) || [clean];
  const out = []; let cur = "";
  for (let s0 of sents) {
    while (s0.length > max) { let k = s0.lastIndexOf(" ", max); if (k < max / 2) k = max; if (cur) { out.push(cur.trim()); cur = ""; } out.push(s0.slice(0, k).trim()); s0 = s0.slice(k); }
    if ((cur + s0).length > max) { if (cur.trim()) out.push(cur.trim()); cur = s0; } else cur += s0;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean).slice(0, maxN);
}
function concatBytes(arrs) { let n = 0; for (const a of arrs) n += a.length; const o = new Uint8Array(n); let k = 0; for (const a of arrs) { o.set(a, k); k += a.length; } return o; }
// one request per chunk (the daily cap is per request), cached by text+voice
async function geminiTts(env, text, g) {
  const full = spokenText(text); if (!full) return null;
  const chunks = ttsSplit(full); const clean = chunks.join(" ");
  const voice = TTS_VOICES[g === "m" ? "m" : "f"]; const ck = "ttsc:" + (await sha1hex(voice + "|" + clean));
  const hit = await env.BOT_STATE.get(ck, "arrayBuffer");
  if (hit) return { bytes: new Uint8Array(hit), mime: "audio/wav", cached: true };
  const pcms = await Promise.all(chunks.map((c) => geminiPcm(env, c, voice).catch(() => null)));
  if (pcms.some((p) => !p)) {
    for (let i = 0; i < pcms.length; i++) if (!pcms[i]) pcms[i] = await geminiPcm(env, chunks[i], voice).catch(() => null);
  }
  if (pcms.some((p) => !p)) {
    const ek = "ttse:" + (await sha1hex(voice + "|" + clean)); const eh = await env.BOT_STATE.get(ek, "arrayBuffer");
    if (eh) return { bytes: new Uint8Array(eh), mime: "audio/mpeg", cached: true, alt: true };
    try {
      const mp3s = []; for (const c of chunks) mp3s.push(await edgeTts(env, c, g === "m" ? "m" : "f"));
      const mp3 = concatBytes(mp3s); try { await env.BOT_STATE.put(ek, mp3, { expirationTtl: 30 * 86400 }); } catch {}
      return { bytes: mp3, mime: "audio/mpeg", alt: true };
    } catch (e) { console.log("tts alt: " + e.message); return null; }
  }
  const bytes = wavWrap(concatBytes(pcms), 24000);
  try { await env.BOT_STATE.put(ck, bytes, { expirationTtl: 30 * 86400 }); } catch {}
  return { bytes, mime: "audio/wav" };
}

async function sendAudioBytes(env, chatId, audio, caption) {
  if (env.__app && env.__cap && await appStore(env, chatId, audio.bytes.buffer.slice(audio.bytes.byteOffset, audio.bytes.byteOffset + audio.bytes.byteLength), "voice.wav", "audio", caption, audio.mime)) return true;
  if (env.__cap && !env.__app) { let bin = ""; for (const b of audio.bytes) bin += String.fromCharCode(b); env.__cap.push({ method: "sendAudio", body: { caption }, audio: btoa(bin) }); return true; }
  const fd = new FormData();
  fd.append("chat_id", String(chatId));
  fd.append("title", "رد من إرث");
  fd.append("performer", "إرث");
  if (caption) fd.append("caption", caption.slice(0, 1000));
  fd.append("audio", new Blob([audio.bytes], { type: audio.mime }), "voice.wav");
  const r = await fetch(`${TG}${env.BOT_TOKEN}/sendAudio`, { method: "POST", body: fd });
  const j = await r.json().catch(() => ({}));
  if (env.__cap && j.ok) env.__cap.push({ method: "sendAudio", body: { media: true, caption: caption || "" }, m: extractMedia(j.result) });
  if (j.ok && j.result && CUR.has(String(chatId)) && env.CHAT) { try { await chatStub(env, chatId).fetch("https://do/ids/add", { method: "POST", body: JSON.stringify({ id: CUR.get(String(chatId)), ids: [j.result.message_id] }) }); } catch {} }
  return j.ok;
}

async function handleVoice(env, chatId, st, media) {
  await typing(env, chatId, "record_voice");
  let bytes;
  try { bytes = await tgFileBytes(env, media.file_id); } catch { bytes = null; }
  if (!bytes) { await sendMsg(env, chatId, "مش قادر أنزّل الفويس من تليجرام، جرب تاني."); return; }
  let text;
  try { text = await transcribe(env, bytes); } catch (e) { console.log("stt: " + e.message); text = ""; }
  if (!text) { await sendMsg(env, chatId, "مسمعتش الرسالة كويس، جرب تاني بصوت أوضح."); return; }
  await memAdd(env, chatId, "u", text, "voice");
  const reply = await routePlainText(env, chatId, st, text, { voice: true });
  if (!reply) return; // a section/doc handler already answered
  const audio = await geminiTts(env, reply);
  if (audio) {
    const ok = await sendAudioBytes(env, chatId, audio, reply.slice(0, 1000));
    if (ok) return;
  }
  await sendLong(env, chatId, reply); // text fallback
}

// ----------------------------------------------------------------- docs via GitHub Actions

const JOB_KIND = { pdf: "PDF", xlsx: "إكسل", docx: "وورد", stickers: "ستيكرات", montage: "فيديو", run: "كود", analyze: "تحليل ملف" };
async function dispatchDocJob(env, chatId, kind, payload) {
  const fake = String(chatId).startsWith("99");
  let job = "", jid = "";
  if (env.__cid && env.CHAT) {
    jid = "j" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const meta = await doj(env, chatId, "/cv/get?id=" + env.__cid);
    const label = (meta && meta.meta && meta.meta.title) || "";
    await doj(env, chatId, "/job/put", { jid, cid: env.__cid, kind, st: "run", t0: Date.now(), label, items: [] });
    const exp = Date.now() + 20 * 60e3;
    job = JSON.stringify({ jid, label, exp, tok: await llmToken(env, "job" + jid + exp), api: "https://erth-bot.erth-bot.workers.dev/job/done", llm: { exp, tok: await llmToken(env, exp), api: "https://erth-bot.erth-bot.workers.dev/llm/code" } });
  }
  try {
    const pj = JSON.parse(payload); const exp2 = Date.now() + 20 * 60e3;
    const sign = async (o) => { if (o && typeof o.file_id === "string" && o.file_id.startsWith("app:")) { const bid = o.file_id.slice(4); o.url = `https://erth-bot.erth-bot.workers.dev/job/file?chat=${chatId}&bid=${bid}&exp=${exp2}&tok=${await llmToken(env, "dl" + chatId + bid + exp2)}`; } };
    await sign(pj); if (Array.isArray(pj.files)) for (const f of pj.files) await sign(f);
    payload = JSON.stringify(pj);
  } catch {}
  if (env.__cap && !env.__app) return true;
  if (fake && !env.__forceDispatch) return true;
  const r = await fetch("https://api.github.com/repos/abdelrahmankhedr1998/erth-bot/actions/workflows/docgen.yml/dispatches", {
    method: "POST",
    headers: { Authorization: `token ${env.GH_PAT}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "erth-worker" },
    body: JSON.stringify({ ref: "main", inputs: { chat_id: String(chatId), kind, payload: String(payload).slice(0, 60000), job } }),
  });
  if (!r.ok && jid) await doj(env, chatId, "/job/done", { jid, ok: false });
  return r.ok;
}

async function noteAck(env, chatId, res) {
  if (env.__cap) return; // app mode: nothing was sent to Telegram
  const id = res && res.result && res.result.message_id;
  if (!id) return;
  try {
    const key = `docgen:ack:${chatId}`;
    const prev = (await env.BOT_STATE.get(key, "json")) || [];
    const list = (Array.isArray(prev) ? prev : [prev]).filter((x) => x && typeof x === "object" && x.id);
    list.push({ id, t: Date.now() });
    await env.BOT_STATE.put(key, JSON.stringify(list.slice(-8)), { expirationTtl: 86400 });
  } catch (e) {}
}

// remove "working on it" acks that are still hanging around after the job had time to finish
async function sweepAcks(env) {
  try {
    const ks = await env.BOT_STATE.list({ prefix: "docgen:ack:" });
    for (const k of ks.keys) {
      const chatId = k.name.slice("docgen:ack:".length);
      if (String(chatId).startsWith("99")) { await env.BOT_STATE.delete(k.name); continue; }
      const list = ((await env.BOT_STATE.get(k.name, "json")) || []).filter((x) => x && typeof x === "object" && x.id);
      const keep = [];
      for (const x of list) {
        if (Date.now() - x.t < 6 * 60e3) { keep.push(x); continue; }
        await tg(env, "deleteMessage", { chat_id: chatId, message_id: x.id }).catch(() => {});
      }
      if (keep.length) await env.BOT_STATE.put(k.name, JSON.stringify(keep), { expirationTtl: 86400 });
      else await env.BOT_STATE.delete(k.name);
    }
  } catch (e) { console.log("sweepAcks: " + String(e.message).slice(0, 80)); }
}

async function handleDocument(env, chatId, st, kind, request, fromMenu) {
  if (request && !(await quotaOk(env, chatId, "doc"))) return;
  if (!request) {
    const example = kind === "pdf" ? "/pdf تقرير عن أسعار الحديد الشهر ده" : "/excel جدول مصاريف شهرية بمعادلات تجميع";
    await sendMsg(env, chatId, `اكتب المطلوب بعد الأمر، مثال:\n${example}`);
    return;
  }
  const ok = await dispatchDocJob(env, chatId, kind, kind === "xlsx" && /قالب|BOQ|حصر|نموذج|فاضي|جدول/.test(request) ? request + "\n(تنبيه: متخترعش أرقام أو أسعار أو بنود من عندك. لو المستخدم ماحددش قيم، سيب الكمية والسعر فاضيين، والمعادلات شغالة وتحسب لما يتملوا، وزوّد صفوف فاضية كفاية للتعبئة، وإجمالي كل قسم وإجمالي عام.)" : request);
  const ack = await sendMsg(env, chatId, ok ? "جاري تجهيز الملف… ⏳ هيوصلك هنا خلال دقيقة." : ERROR_TEXT);
  if (ok) await noteAck(env, chatId, ack);
}

// ----------------------------------------------------------------- stickers

async function handleStickerMedia(env, chatId, st, fileId, kind, suffix) {
  st.stickers = st.stickers || [];
  if (st.stickers.length >= 30) {
    await sendMsg(env, chatId, "الباكدج بياخد 30 ستيكر بالكتير. ابعت /done وأجهزه، وبعدها /clear لباكدج جديد.");
    return;
  }
  st.stickers.push({ file_id: fileId, kind, suffix });
  await putState(env, chatId, st);
  const n = st.stickers.length;
  const left = 3 - n;
  const text = n < 3 ? `استلمت ${n} ✅ — محتاج ${left} كمان على الأقل، أو /done لما تخلص.` : `استلمت ${n} ✅ — ابعت كمان، أو /done وأنا أجهز الباكدج.`;
  await sendMsg(env, chatId, text);
}

// ----------------------------------------------------------------- sites

const SITE_BASE = "https://erth-bot.erth-bot.workers.dev";
const SITE_DATA_SYS =
  "أنت كاتب محتوى مواقع بالعربي. هتاخد وصف موقع وتطلع JSON بس، من غير أي كلام قبله أو بعده، " +
  "بالشكل ده بالظبط:\n" +
  '{"theme":"dark|light|warm|fresh","title":"اسم الموقع أو الشخص","tagline":"سطر تعريفي قصير",' +
  '"hero_text":"جملة أو جملتين تحت العنوان","cta":"نص الزر",' +
  '"about_title":"عنوان قسم النبذة","about":"فقرة من 2-3 جمل",' +
  '"cards":[{"icon":"إيموجي واحد","title":"عنوان قصير","text":"جملة أو جملتين"}],' +
  '"contact_title":"عنوان قسم التواصل","links":[{"label":"واتساب","href":"https://wa.me/..."}],' +
  '"footer":"سطر الفوتر"}\n' +
  "قواعد: محتوى عربي حقيقي مفيد ومختصر، جمل قصيرة من غير مبالغة أو كلام تسويقي فاضي. " +
  "cards من 3 لـ4 عناصر. links لحد 3 عناصر والـhref يبقى https:// أو mailto: أو tel: أو #. " +
  "لو معلومة زي رقم تليفون أو إيميل مش موجودة في الوصف متخترعهاش خالص، سيب links فاضية. " +
  "theme اختار الأنسب لطبيعة الموقع.";

function esc(v) {
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function usableHref(h) {
  const s = String(h || "").trim();
  if (!/^(https?:\/\/|mailto:|tel:|#)/i.test(s)) return null;
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (!(u.pathname + u.search).replace(/^\/+/, "")) return null;
    } catch (e) { return null; }
  }
  if (/^(mailto:|tel:)$/i.test(s)) return null;
  return s;
}

function safeHref(h) {
  const s = usableHref(h);
  return s ? esc(s) : null;
}

const SITE_THEMES = {
  dark: { bg: "#0a0f1e", panel: "#131a2e", text: "#eef2ff", muted: "#9aa7c2", accent: "#6d8bff", accent2: "#a06bff", line: "rgba(255,255,255,.09)" },
  light: { bg: "#f5f7fb", panel: "#ffffff", text: "#101827", muted: "#5b667a", accent: "#2563eb", accent2: "#7c3aed", line: "rgba(16,24,39,.10)" },
  warm: { bg: "#fff7f0", panel: "#ffffff", text: "#2a1a12", muted: "#7a6153", accent: "#e2703a", accent2: "#c2410c", line: "rgba(42,26,18,.10)" },
  fresh: { bg: "#f1fbf6", panel: "#ffffff", text: "#0d2a22", muted: "#4d6b62", accent: "#0e9f6e", accent2: "#0d9488", line: "rgba(13,42,34,.10)" },
};

function renderSiteTemplate(d) {
  const t = SITE_THEMES[d.theme] || SITE_THEMES.dark;
  const cards = (Array.isArray(d.cards) ? d.cards : []).slice(0, 4).map((c) => `
      <div class="card">
        <div class="ico">${esc(c.icon || "•")}</div>
        <h3>${esc(c.title)}</h3>
        <p>${esc(c.text)}</p>
      </div>`).join("");
  const links = (Array.isArray(d.links) ? d.links : []).filter((l) => l && l.label).slice(0, 3)
    .map((l) => ({ label: l.label, href: safeHref(l.href) }))
    .filter((l) => l.href)
    .map((l) => `<a class="pill" href="${l.href}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join("");
  const title = esc(d.title || "موقع");
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${esc(d.tagline || "")}">
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  :root{--bg:${t.bg};--panel:${t.panel};--text:${t.text};--muted:${t.muted};--accent:${t.accent};--accent2:${t.accent2};--line:${t.line}}
  html{scroll-behavior:smooth}
  body{background:var(--bg);color:var(--text);font-family:system-ui,-apple-system,"Segoe UI",Tahoma,Arial,sans-serif;line-height:1.75;-webkit-font-smoothing:antialiased}
  .wrap{max-width:1040px;margin:0 auto;padding:0 22px}
  header.hero{position:relative;overflow:hidden;padding:96px 0 88px;text-align:center}
  header.hero::before{content:"";position:absolute;inset:-40% -10% auto;height:120%;background:
    radial-gradient(closest-side,rgba(255,255,255,.16),transparent 70%) 20% 30%/60% 60% no-repeat,
    radial-gradient(closest-side,rgba(255,255,255,.12),transparent 70%) 80% 10%/55% 55% no-repeat,
    linear-gradient(135deg,var(--accent),var(--accent2));filter:saturate(1.05);z-index:-1}
  .hero h1{font-size:clamp(32px,5.2vw,58px);line-height:1.15;font-weight:800;letter-spacing:-.5px;color:#fff;text-shadow:0 2px 18px rgba(0,0,0,.18)}
  .hero .tag{margin-top:14px;font-size:clamp(16px,2.2vw,21px);font-weight:600;color:rgba(255,255,255,.95)}
  .hero p.sub{margin:16px auto 0;max-width:640px;color:rgba(255,255,255,.88);font-size:16px}
  .cta{display:inline-block;margin-top:30px;padding:13px 30px;border-radius:999px;background:#fff;color:#111827;font-weight:700;text-decoration:none;box-shadow:0 10px 30px rgba(0,0,0,.18);transition:transform .15s ease,box-shadow .15s ease}
  .cta:hover{transform:translateY(-2px);box-shadow:0 16px 38px rgba(0,0,0,.24)}
  section{padding:64px 0}
  section + section{border-top:1px solid var(--line)}
  h2{font-size:clamp(22px,3vw,30px);font-weight:800;margin-bottom:18px}
  .about p{color:var(--muted);font-size:17px;max-width:760px}
  .grid{display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(215px,1fr));margin-top:26px}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:26px 22px;box-shadow:0 12px 30px rgba(8,12,24,.06);transition:transform .16s ease,box-shadow .16s ease}
  .card:hover{transform:translateY(-4px);box-shadow:0 18px 40px rgba(8,12,24,.12)}
  .card .ico{font-size:30px;line-height:1;margin-bottom:12px}
  .card h3{font-size:18px;margin-bottom:8px}
  .card p{color:var(--muted);font-size:15px}
  .contact .row{display:flex;flex-wrap:wrap;gap:12px;margin-top:22px}
  .pill{display:inline-block;padding:11px 22px;border-radius:999px;background:var(--panel);border:1px solid var(--line);color:var(--text);text-decoration:none;font-weight:600;font-size:15px;transition:border-color .15s ease,transform .15s ease}
  .pill:hover{border-color:var(--accent);transform:translateY(-2px)}
  footer{padding:34px 0 44px;border-top:1px solid var(--line);color:var(--muted);font-size:14px;text-align:center}
  @media (max-width:600px){header.hero{padding:72px 0 64px}section{padding:48px 0}}
</style>
</head>
<body>
<header class="hero">
  <div class="wrap">
    <h1>${title}</h1>
    ${d.tagline ? `<div class="tag">${esc(d.tagline)}</div>` : ""}
    ${d.hero_text ? `<p class="sub">${esc(d.hero_text)}</p>` : ""}
    ${links && d.cta ? `<a class="cta" href="#contact">${esc(d.cta)}</a>` : ""}
  </div>
</header>
${d.about ? `<section class="about"><div class="wrap"><h2>${esc(d.about_title || "نبذة")}</h2><p>${esc(d.about)}</p></div></section>` : ""}
${cards ? `<section><div class="wrap"><h2>${esc(d.about_title ? "التفاصيل" : "التفاصيل")}</h2><div class="grid">${cards}</div></div></section>` : ""}
${links ? `<section class="contact" id="contact"><div class="wrap"><h2>${esc(d.contact_title || "تواصل معي")}</h2><div class="row">${links}</div></div></section>` : ""}
<footer><div class="wrap">${esc(d.footer || d.title || "")}</div></footer>
</body>
</html>`;
}

function parseJsonLoose(raw) {
  const s = String(raw || "");
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("no json");
  return JSON.parse(s.slice(a, b + 1));
}

const SITE_SYS = "أنت مطور ويب محترف. اكتب صفحة ويب كاملة في ملف HTML واحد (CSS وJS جوه الملف، من غير مكتبات خارجية ولا صور خارجية) تنفّذ بالظبط اللي المستخدم طلبه وتشتغل فعلاً. اقرا الطلب حرفياً وبعناية: لو فيه كلمة غامضة اختار التفسير الأقرب لقصد المستخدم (مثلاً «عداد فونت ثانية» معناها عداد أرقام بخط كبير بيزيد كل ثانية، مش أداة لقياس حجم الخط). اللغة العربية RTL (dir=rtl و lang=ar)، خط system-ui، تصميم حديث أنيق ومتجاوب للموبايل أولاً، ألوان متناسقة وتباين عالي. لو الطلب أداة أو عداد أو لعبة أو حاسبة أو تايمر: الوظيفة هي محور الصفحة وتظهر كبيرة وواضحة من غير شرح زيادة، وتشتغل بجافاسكريبت حقيقي، وتبدأ لوحدها لو الطلب كده. لو الطلب موقع تعريفي أو متجر أو صفحة شخصية: محتوى حقيقي مقنع ومكتوب بعناية (عنوان رئيسي، أقسام واضحة، تفاصيل واقعية، زرار تواصل أو شراء شغال، فوتر)، مفيش lorem ولا كروت فاضية ولا placeholder. الصور: ممنوع <img> بروابط خارجية أو فاضية، استخدم إيموجي كبير أو تدرجات CSS أو SVG جوه الصفحة بدل الصور. لو الطلب عداد أو ساعة أو تايمر: الرقم يبقى ضخم جداً (font-size لا يقل عن clamp(5rem,26vw,14rem)) في نص الشاشة. كل id بتستخدمه في الجافاسكريبت لازم يكون موجود في الـ HTML. ارجع الكود بس من <!doctype html> لـ </html> من غير شرح ولا علامات ```.";
const SITE_RICH = "أنت مطور ويب ومصمم محترف. اكتب موقع كامل غني في ملف HTML واحد (CSS وJS جوه الملف، من غير مكتبات ولا خطوط خارجية) ينفّذ بالظبط اللي المستخدم طلبه. اللغة العربية RTL (dir=rtl و lang=ar)، خط system-ui، موبايل أولاً ومتجاوب، لوحة ألوان واحدة متناسقة معرّفة في متغيرات CSS (لون أساسي ولون مميز وخلفية فاتحة أو داكنة بشكل متّسق في الصفحة كلها، وتباين عالي)، مسافات وأحجام خط متدرجة. المحتوى لازم يكون كامل وواقعي ومكتوب بعناية بالمصري الفصيح البسيط، ومفيش lorem ولا نص تجريبي. الأقسام المطلوبة بالترتيب كحد أدنى: (1) هيدر ثابت فيه الاسم وروابط تنقل لأقسام الصفحة، (2) قسم رئيسي hero بصورة خلفية كبيرة (مع طبقة داكنة شفافة فوقها عشان النص يبان) وعنوان قوي وسطر فرعي تحته وزرار، (3) نبذة عن المشروع أو النشاط، (4) المميزات في 4 كروت، كل كارت فيه أيقونة بالشكل {{ICON:اسم}} واسم الأيقونة واحد من: shield, home, tree, pool, car, gym, map, star, bolt, key, sun, building, heart, wifi, phone, clock (اختار الأنسب لمعنى الميزة، ولا تكتب SVG بنفسك أبداً)، وعنوان ووصف، من غير صور، (5) معرض صور فيه 3 صور، (6) الأنواع أو الباقات أو الأسعار (العملة جنيه مصري «ج.م» إلا لو طلب المستخدم عملة تانية) في جدول أو كروت مع ملاحظة صغيرة إن الأرقام استرشادية ويتم تعديلها، (7) الموقع بعنوان ونص عن المنطقة، (8) تواصل: نموذج (اسم وتليفون ورسالة) بيفتح واتساب برسالة جاهزة عن طريق رابط https://wa.me/ وزرار واتساب ثابت (رقم الواتساب في سطر «رقم الواتساب» آخر الطلب؛ لو مكتوب «غير متوفر» ممنوع تكتب أي رقم تليفون أو رابط wa.me، وخلي نموذج التواصل يعرض رسالة شكر بالجافاسكريبت من غير زرار واتساب)، (9) فوتر. الصور: ممنوع تماماً أي أشكال هندسية (دايرة أو مربع أو مثلث) أو إيموجي أو تدرجات كبديل للصور. كل صورة تتكتب بالشكل <img src=\"{{IMG:english description}}\" alt=\"وصف عربي\" loading=\"lazy\"> ولصورة الـ hero وأي صورة عريضة تتكتب {{IMG:wide|english description}} وممكن تستخدمها كمان داخل background-image:url({{IMG:wide|...}}). الوصف بالإنجليزي، مفصل (النوع والإضاءة والمكان والأسلوب)، من غير كلام مكتوب في الصورة. استخدم 5 صور بالظبط (hero واحدة عريضة، ونبذة واحدة، و3 للمعرض) بوصف مختلف لكل واحدة، وماتزودش. كل id في الجافاسكريبت لازم يكون موجود في الـ HTML. ارجع الكود بس من <!doctype html> لـ </html> من غير شرح ولا علامات ```.";
const SITE_ICONS = {
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4",
  home: "M3 11l9-8 9 8M5 10v10h14V10M10 20v-6h4v6",
  tree: "M12 22v-6M12 16c-4 0-6-3-5-6-2-2-1-6 2-6 1-2 5-2 6 0 3 0 4 4 2 6 1 3-1 6-5 6z",
  pool: "M2 19c2 0 2-1 4-1s2 1 4 1 2-1 4-1 2 1 4 1 2-1 4-1M2 15c2 0 2-1 4-1s2 1 4 1 2-1 4-1 2 1 4 1 2-1 4-1M8 12V6a2 2 0 014 0M15 12V6a2 2 0 014 0M8 8h7",
  car: "M5 16l1.5-5a2 2 0 012-1.5h7a2 2 0 012 1.5L19 16v4h-2v-1.5H7V20H5zM8 13.5h.01M16 13.5h.01",
  gym: "M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12",
  map: "M12 22s7-6 7-12a7 7 0 00-14 0c0 6 7 12 7 12zM12 12a2.5 2.5 0 100-5 2.5 2.5 0 000 5z",
  star: "M12 3l2.7 5.5 6 .9-4.4 4.2 1 6L12 16.8 6.7 19.6l1-6L3.3 9.4l6-.9z",
  bolt: "M13 2L4 14h7l-1 8 9-12h-7z",
  key: "M14 10a4 4 0 11-1.2-2.8M12.5 11.5L21 20M17 16l2-2M15 18l2-2",
  sun: "M12 7a5 5 0 100 10 5 5 0 000-10zM12 1v3M12 20v3M1 12h3M20 12h3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1",
  building: "M5 21V4a1 1 0 011-1h8a1 1 0 011 1v17M15 9h3a1 1 0 011 1v11M8 7h4M8 11h4M8 15h4M3 21h18",
  heart: "M12 21s-8-5-8-11a4.5 4.5 0 018-3 4.5 4.5 0 018 3c0 6-8 11-8 11z",
  wifi: "M2 9a15 15 0 0120 0M5 12.5a10 10 0 0114 0M8.5 16a5 5 0 017 0M12 19.5h.01",
  phone: "M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z",
  clock: "M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2",
};
function siteIcon(n) { const d = SITE_ICONS[(n || "").trim().toLowerCase()] || SITE_ICONS.star; return `<svg class="ic" viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`; }
const IMG_RE = /\{\{IMG:([^}]+)\}\}/g;
const DEV_RE = /(^|\s)(طوّر|طور|كمّل|كمل|كملها|كمّلها|حسّن|حسن|عدّل|عدل|زوّد|زود|ضيف|أضف|اضف|develop|improve|complete|upgrade)(\s|$|ه|ها)/i;
async function genSiteImage(env, desc) {
  const wide = /^wide\|/i.test(desc); const p = desc.replace(/^wide\|/i, "").trim().slice(0, 500) + ", photorealistic, high quality, natural lighting, sharp focus, no text, no watermark";
  const w = wide ? 768 : 512, h = wide ? 432 : 512;
  const tries = [
    async () => { const fd = new FormData(); fd.append("prompt", p); fd.append("width", String(w)); fd.append("height", String(h)); return cfImageRun(env, "@cf/black-forest-labs/flux-2-klein-9b", fd); },
    async () => cfImageRun(env, "@cf/black-forest-labs/flux-1-schnell", { prompt: p, steps: 4 }),
    async () => cfImageRun(env, "@cf/leonardo/lucid-origin", { prompt: p, steps: 4 }),
    async () => hfImage(env, p, w, h),
    async () => { const r = await fetch(`${POLL_IMG}/${encodeURIComponent(p)}?width=${w}&height=${h}&nologo=true&seed=${Math.floor(Math.random() * 9999)}`); if (!r.ok) throw new Error("poll " + r.status); return new Uint8Array(await r.arrayBuffer()); },
  ];
  for (const t of [...tries, tries[3]]) { try { const b = await t(); if (b && b.length > 5000) return b; } catch (e) { console.log("site img: " + e.message); await new Promise((r) => setTimeout(r, 1500)); } }
  return null;
}
async function materializeSite(env, html, slug) {
  const descs = [...new Set([...html.matchAll(IMG_RE)].map((m) => m[1].trim()))].slice(0, 5);
  const map = {}; let fails = 0;
  const mk = (d, i) => (async () => {
    const b = await genSiteImage(env, d);
    if (b) { await env.BOT_STATE.put(`simg:${slug}:${i}`, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), { expirationTtl: 365 * 86400 }); map[d] = `/s/${slug}/i${i}.jpg`; } else fails++;
  })();
  for (let i = 0; i < descs.length; i += 3) await Promise.all(descs.slice(i, i + 3).map((d, k) => mk(d, i + k)));
  const FALL = "data:image/svg+xml;utf8," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='800' height='500'><rect width='800' height='500' fill='#d9dde3'/></svg>");
  const SAFE = "<style>svg.ic{display:block;margin:0 auto .6rem;color:var(--color-primary,var(--primary,#b8860b))}html,body{overflow-x:hidden;max-width:100%}img,svg,video{max-width:100%}img{height:auto}header,nav{flex-wrap:wrap}header nav{display:flex;flex-wrap:wrap;gap:.2rem .9rem;justify-content:center}header{gap:.4rem;padding-top:.5rem!important;padding-bottom:.5rem!important}.hero{min-height:70vh}section[id]{scroll-margin-top:90px}.gallery .cards,.gallery>div{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}</style>";
  html = html.replace(/<\/head>/i, SAFE + "</head>");
  html = html.replace(/\{\{ICON:([^}]*)\}\}/g, (m, n) => siteIcon(n));
  const out = html.replace(IMG_RE, (m, d) => map[d.trim()] || FALL);
  return { html: out, n: descs.length, fails };
}
const FUNC_RE = /(عداد|تايمر|مؤقت|ساعة|ساعه|حاسبة|حاسبه|لعبة|لعبه|تحويل|قائمة مهام|todo|quiz|اختبار|كويز|calculator|counter|timer|clock|game|stopwatch|ستوب)/i;
function siteCheck(html, req, edit) {
  if (!/<html[\s>]/i.test(html) || !/<\/html>\s*$/i.test(html)) return "incomplete document";
  const body = (html.match(/<body[^>]*>([\s\S]*?)<\/body>/i) || [, ""])[1].replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (body.length < 12) return "empty body";
  if (/<img[^>]+src\s*=\s*["']\s*(https?:|\/\/|["'])/i.test(html) || /<img(?![^>]*\bsrc=)/i.test(html)) return "external or empty image";
  if (/lorem ipsum|نص تجريبي|placeholder text|اكتب هنا النص/i.test(html)) return "placeholder text";
  if (!FUNC_RE.test(req) || edit) {
    const imgs = (html.match(/\{\{IMG:[^}]+\}\}/g) || []).length + (html.match(/\/s\/s[a-z0-9]+\/i\d+\.jpg/g) || []).length;
    if (imgs < (edit ? 3 : 5)) return "too few images (" + imgs + ")";
    if (html.length < 5500) return "page too thin";
    if ((html.match(/<section\b/gi) || []).length < 5) return "too few sections";
    if (!/<meta[^>]+viewport/i.test(html)) return "no viewport";
    if (/<div[^>]*class="[^"]*(circle|square|triangle|shape|placeholder)[^"]*"[^>]*>\s*<\/div>/i.test(html)) return "shape placeholder";
    if (sitePhone(req) && /wa\.me/i.test(html) === false) return "no whatsapp contact";
    if ((html.match(/\{\{ICON:/g) || []).length < (edit ? 0 : 4)) return "no icons";
    if (!edit && (html.match(/<svg\b/gi) || []).length > 2) return "hand-written svg shapes";
  }
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join("\n");
  if (FUNC_RE.test(req)) { if (scripts.length < 120 || !/(setInterval|setTimeout|addEventListener|onclick|requestAnimationFrame)/.test(scripts + html)) return "functional request without working script"; }
  if (/(عداد|تايمر|مؤقت|ساعة|ساعه|counter|timer|clock|stopwatch|ستوب)/i.test(req)) {
    let big = 0;
    for (const m of html.matchAll(/font-size\s*:\s*([^;}"']+)/gi)) for (const n of m[1].matchAll(/([\d.]+)\s*(rem|em|px|vw|vmin|vh)/gi)) { const v = parseFloat(n[1]); const u = n[2].toLowerCase(); big = Math.max(big, u === "px" ? v / 16 : u === "vw" || u === "vmin" || u === "vh" ? v / 4 : v); }
    if (big < 5) return "display number too small";
  }
  const AUTO = /(بيزيد|يزيد|تزيد|بتزيد|يعد|بيعد|يعدّ|تصاعدي).{0,40}(كل|لوحده|لوحدها|تلقائي|ثاني|ثانيه)|(لوحده|تلقائي|automatic|auto).{0,30}(يزيد|بيزيد|عد|زيادة)|increment\w*.{0,30}(every|second|auto)/i;
  if (AUTO.test(req) && !/(ساعة|ساعه|وقت|clock|time)/i.test(req)) {
    if (!/setInterval/.test(scripts)) return "auto counter needs setInterval";
    if (/new Date|toLocale(Time|Date)String|Intl\.DateTimeFormat/.test(scripts)) return "clock instead of counter";
    if (!/(\+\+|\+=\s*1\b|=\s*\w+\s*\+\s*1\b)/.test(scripts)) return "no increment";
  }
  const ids = new Set([...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]));
  for (const m of scripts.matchAll(/getElementById\(\s*["']([^"']+)["']\s*\)/g)) if (!ids.has(m[1])) return "script uses missing id " + m[1];
  let depth = { "(": 0, "{": 0, "[": 0 }; const pair = { ")": "(", "}": "{", "]": "[" };
  const code = scripts.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/[^\n]*/g, "$1").replace(/`(?:\\.|[^`\\])*`/g, "``").replace(/"(?:\\.|[^"\\\n])*"/g, '""').replace(/'(?:\\.|[^'\\\n])*'/g, "''");
  for (const ch of code) { if (depth[ch] !== undefined) depth[ch]++; else if (pair[ch]) { depth[pair[ch]]--; if (depth[pair[ch]] < 0) return "unbalanced script"; } }
  if (depth["("] || depth["{"] || depth["["]) return "unbalanced script";
  return "";
}
function cleanSiteHtml(raw) {
  let t = String(raw || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const f = t.match(/```(?:html)?\s*([\s\S]*?)```/i); if (f && /<html|<!doctype/i.test(f[1])) t = f[1].trim();
  const a = t.search(/<!doctype html|<html/i); if (a > 0) t = t.slice(a);
  const z = t.toLowerCase().lastIndexOf("</html>"); if (z > 0) t = t.slice(0, z + 7);
  if (!/<meta[^>]+viewport/i.test(t)) t = t.replace(/<head[^>]*>/i, (m) => m + '<meta name="viewport" content="width=device-width, initial-scale=1">');
  return t;
}
function sitePhone(t) { const m = String(t || "").replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[\s-]/g, "").match(/(?:\+?20|0)(1[0125]\d{8})/); return m ? "20" + m[1] : ""; }
function prevPhone(h) { const m = String(h || "").match(/wa\.me\/(20[0-9]{10})/g) || []; for (const x of m) { const n = x.slice(6); if (n !== "201000000000") return n; } return ""; }
function fixContact(html, phone) {
  if (phone) return html.replace(/2010{9}/g, phone);
  return html.replace(/<a\b[^>]*wa\.me\/2010{9}[^>]*>[\s\S]*?<\/a>/gi, "").replace(/window\.open\([^;]*wa\.me\/2010{9}[^;]*;/g, "alert('شكراً، سجلنا بياناتك وهنتواصل معاك');").replace(/https:\/\/wa\.me\/2010{9}[^"'`\s)]*/g, "#");
}
async function generateSite(env, request, prevHtml) {
  const rich = !FUNC_RE.test(request) || !!prevHtml;
  const edit = !!prevHtml;
  const sys = rich ? SITE_RICH : SITE_SYS;
  const user = (edit ? "الصفحة الحالية (حافظ على اللي موجود ومتصمم كويس وطوّره، وكمّل الأقسام الناقصة، وخلي الصور الموجودة /s/... زي ما هي، وأضف صور جديدة بنفس صيغة {{IMG:...}}):\n" + prevHtml.slice(0, 40000) + "\n\nالتعديل المطلوب بالحرف: " : "طلب المستخدم بالحرف (نفّذ الوظيفة المطلوبة بالظبط، ولا تضيف ساعة أو تاريخ إلا لو طلبهم صراحة):\n") + request + "\nرقم الواتساب: " + (sitePhone(request) || prevPhone(prevHtml) || "غير متوفر");
  const html = await complete(env, [{ role: "system", content: sys }, { role: "user", content: user }], { task: "strong", noDate: true, maxTokens: rich ? 12000 : 6000, temperature: 0.5, maxTries: 4, validate: (o) => siteCheck(cleanSiteHtml(o), request, edit) });
  return fixContact(cleanSiteHtml(html), sitePhone(request) || prevPhone(prevHtml) || "");
}

async function saveSite(env, html) {
  const slug = "s" + crypto.randomUUID().replace(/-/g, "").slice(0, 10);
  await env.BOT_STATE.put(`site:${slug}`, html);
  return slug;
}

async function handleSite(env, chatId, st, request, fromMenu) {
  if (request && !(await quotaOk(env, chatId, "site"))) return;
  if (!request) {
    await sendMsg(env, chatId, "اكتبلي الموقع عايزه يبقى عن إيه، مثال:\n/site صفحة شخصية باسمي فيها شغلي وطرق التواصل");
    return;
  }
  const lk = `lastsite:${chatId}:${env.__cid || ""}`;
  let prevHtml = null;
  if (DEV_RE.test(request)) { try { const ls = await env.BOT_STATE.get(lk); if (ls) prevHtml = await env.BOT_STATE.get(`site:${ls}`); } catch {} }
  try { await env.BOT_STATE.put(`lastreq:${chatId}:${env.__cid || ""}`, request, { expirationTtl: 86400 }); } catch {}
  const siteAck = await sendMsg(env, chatId, prevHtml ? "بطوّر الصفحة… ⏳" : "بجهز الموقع… ⏳");
  await noteAck(env, chatId, siteAck);
  let html, rep = { n: 0, fails: 0 };
  const slug = "s" + crypto.randomUUID().replace(/-/g, "").slice(0, 10);
  try {
    html = await generateSite(env, request, prevHtml);
    rep = await materializeSite(env, html, slug);
    if (rep.n && rep.fails > 0) { await sendMsg(env, chatId, "مولّد الصور واقف دلوقتي، ومش هسلّمك موقع من غير صور حقيقية. قولّي (جرّب تاني) بعد شوية وهجهزه لك."); return; }
    html = rep.html;
  } catch (e) {
    console.log("site: " + e.message);
    await sendMsg(env, chatId, "معرفتش أجهز الموقع دلوقتي، جرب تاني بعد شوية.");
    return;
  }
  await env.BOT_STATE.put(`site:${slug}`, html);
  try {
    await env.BOT_STATE.put(lk, slug, { expirationTtl: 30 * 86400 });
    const key = `sites:${chatId}`;
    const list = (await env.BOT_STATE.get(key, "json")) || [];
    list.push({ slug, title: request.slice(0, 80), at: Date.now() });
    await env.BOT_STATE.put(key, JSON.stringify(list.slice(-20)));
  } catch (e) {}
  await sendMsg(env, chatId, `الموقع جاهز: ${SITE_BASE}/s/${slug}` + (rep.fails ? "\n(في " + rep.fails + " صورة مقدرتش أولّدها، قولّي (طوّر الصفحة) وأكمّلها)" : ""));
}

async function handleMontageMedia(env, chatId, st, fileId) {
  st.montage = st.montage || [];
  if (st.montage.length >= 10) {
    await sendMsg(env, chatId, "الفيديو بياخد 10 صور بالكتير. ابعت /done وأنا أجهزه.");
    return;
  }
  st.montage.push({ file_id: fileId });
  await putState(env, chatId, st);
  const n = st.montage.length;
  await sendMsg(env, chatId, n < 2
    ? `استلمت ${n} ✅ — محتاج صورة كمان على الأقل.`
    : `استلمت ${n} ✅ — ابعت كمان، أو /done وأنا أجهز الفيديو.`);
}

const LANG_DETECT = [
  ["javascript", /(جافا\s*سكريبت|جافاسكريبت|javascript|node\.?js|\bnode\b|\bjs\b)/i],
  ["cpp", /(سي\s*بلس\s*بلس|c\+\+|cpp)/i],
  ["java", /(جافا|\bjava\b)/i],
  ["go", /(\bgo\b|golang|جو لانج|بلغة جو)/i],
  ["ruby", /(روبي|\bruby\b)/i],
  ["php", /(\bphp\b|بي اتش بي)/i],
  ["bash", /(\bbash\b|باش|شل سكريبت|shell)/i],
  ["c", /(\bc\b|سي\s*(?=لغة|بلغة|كود|برنامج)|لغة سي|بلغة سي)/i],
  ["python", /(بايثون|بايثن|python)/i],
];
const LANG_LABEL = { python: "Python", javascript: "JavaScript", bash: "Bash", c: "C", cpp: "C++", java: "Java", go: "Go", ruby: "Ruby", php: "PHP" };
function codeSys(lang) {
  const extra = lang === "java" ? " The public class must be named Main." : lang === "go" ? " Use package main with only the standard library." : lang === "python" ? " Use the standard library, plus matplotlib/pandas/numpy only if needed; save charts with plt.savefig('chart.png')." : "";
  return `You are an expert programmer. Write ONE complete, runnable ${LANG_LABEL[lang]} program for the user's request. Output ONLY the code, no explanation, no code fences. The program must finish by itself in under 20 seconds: no servers, no GUI, no infinite loops, no waiting. Standard library only, no input(), no network, no files that don't exist. Print results clearly; text shown to the user can be in Egyptian Arabic. If the task needs unavailable data, use reasonable sample data.${extra}`;
}
function detectLang(text) {
  const m = text.match(/^\s*(py|python|js|node|bash|sh|c|cpp|c\+\+|java|go|ruby|rb|php)\s+/i);
  if (m) { const k = m[1].toLowerCase(); const map = { py: "python", js: "javascript", node: "javascript", sh: "bash", "c++": "cpp", rb: "ruby" }; return { lang: map[k] || k, rest: text.slice(m[0].length) }; }
  for (const [l, re] of LANG_DETECT) if (re.test(text)) return { lang: l, rest: text };
  return { lang: "python", rest: text };
}

function stripFences(raw) {
  let s = String(raw || "").trim();
  const m = s.match(/```(?:\w+)?\s*([\s\S]*?)```/);
  if (m) s = m[1].trim();
  else if (s.startsWith("```")) s = s.replace(/^```\w*\n?/, "").replace(/```\s*$/, "").trim();
  return s;
}

async function handleCode(env, chatId, st, request0, fromMenu) {
  if (request0 && !(await quotaOk(env, chatId, "code"))) return;
  if (!request0) {
    await sendMsg(env, chatId, "اكتبلي عايز كود يعمل إيه وبأنهي لغة، مثال:\n/code سكربت يحسب الفايدة المركبة على 50000 بنسبة 18% لمدة 3 سنين\n/code js ترتيب قايمة أرقام\n\nاللغات: Python, JavaScript, Bash, C, C++, Java, Go, Ruby, PHP.\nولو معاك كود جاهز ابعته بين ``` وأنا أشغله وأصلحه لو فيه غلط.");
    return;
  }
  if (!/```/.test(request0) && /(موقع|صفحة ويب|صفحه ويب|لاندينج|landing|متجر|html)/i.test(request0) && !/(سكريبت|بايثون|python|javascript|بلغة)/i.test(request0)) { await handleSite(env, chatId, st, request0, false); return; }
  const { lang, rest } = detectLang(request0);
  let request = rest;
  let code = null;
  const fence = request0.match(/```(\w*)\n?([\s\S]*?)```/);
  let lang2 = lang;
  if (fence && fence[2].trim().length > 5) {
    code = fence[2].trim();
    const tag = fence[1].toLowerCase();
    const tm = { py: "python", python: "python", js: "javascript", javascript: "javascript", node: "javascript", sh: "bash", bash: "bash", c: "c", cpp: "cpp", java: "java", go: "go", rb: "ruby", ruby: "ruby", php: "php" };
    if (tm[tag]) lang2 = tm[tag];
    request = request0.replace(fence[0], "").trim() || "run this code";
  }
  const lg = lang2;
  if (!code) {
    const writeAck = await sendMsg(env, chatId, `بكتب الكود (${LANG_LABEL[lg]})… ⏳`);
    await noteAck(env, chatId, writeAck);
    try {
      const msgs = [{ role: "system", content: codeSys(lg) }, { role: "user", content: request }];
      code = stripFences(await complete(env, msgs, { task: "strong", maxTokens: 3500 }));
    } catch (e) {
      console.log("code gen: " + e.message);
      await sendMsg(env, chatId, "معرفتش أكتب الكود دلوقتي، جرب تاني بعد شوية.");
      return;
    }
  }
  if (!code || code.length < 10) { await sendMsg(env, chatId, "الأمر ده بيكتب الكود بنفسه من وصفك. اكتب عايز الكود يعمل إيه وباللغة، مثال: /code اطبع الأرقام من 1 لـ 5 بالبايثون. ولو عندك كود جاهز الصقه في /code وهشغله."); return; }
  const exp = Date.now() + 15 * 60e3;
  const ok = await dispatchDocJob(env, chatId, "run", JSON.stringify({ code, lang: lg, request: request.slice(0, 200), exp, tok: await llmToken(env, exp), api: "https://erth-bot.erth-bot.workers.dev/llm/code" }));
  const ack = await sendMsg(env, chatId, ok ? "بشغله وأبعتلك النتيجة… ⏳ (لو فيه خطأ هصلحه وأشغله تاني)" : ERROR_TEXT);
  if (ok) await noteAck(env, chatId, ack);
}

function fakeBridge(env, b) {
  if (!env.BRIDGE_TOKEN || b.t !== env.BRIDGE_TOKEN) return { error: "no" };
  if (b.op === "drive") return { r: [{ name: "تجربة.xlsx" }] };
  if (b.op === "mail") return { r: [{ subject: "test mail", from: "a@b.c" }] };
  return { r: "unknown" };
}

async function bridgeCall(env, chatId, op, a) {
  const url = await env.BOT_STATE.get(`link:${chatId}`);
  if (!url) return { err: "no_link" };
  try {
    let j;
    if (url === `${SITE_BASE}/fake-bridge`) j = fakeBridge(env, { t: env.BRIDGE_TOKEN, op, a }); // a worker cannot fetch its own workers.dev URL
    else {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ t: env.BRIDGE_TOKEN, op, a }), redirect: "follow" });
      j = await r.json();
    }
    if (j.error) return { err: "rejected" };
    return { r: j.r };
  } catch (e) { return { err: "unreachable" }; }
}

function fmtBridge(op, r) {
  if (!Array.isArray(r)) return String(r).slice(0, 3500);
  if (!r.length) return "مفيش نتايج.";
  if (op === "drive") return r.map((f, i) => `${i + 1}. ${f.name}`).join("\n");
  if (op === "mail") return r.map((m, i) => `${i + 1}. ${m.subject}\n   ${m.from}`).join("\n");
  return JSON.stringify(r).slice(0, 3500);
}

async function handleBridge(env, chatId, op, arg) {
  const a = op === "drive" ? { q: arg ? `fullText contains '${arg.replace(/'/g, "")}'` : "trashed=false", n: 8 } : { q: arg || "in:inbox", n: 5 };
  const res = await bridgeCall(env, chatId, op, a);
  if (res.err === "no_link") { await sendMsg(env, chatId, "لسه مربطتش جوجل. ابعت /link ومعاه اللينك."); return; }
  if (res.err) { await sendMsg(env, chatId, "معرفتش أوصل لحسابك دلوقتي. جرب /link تاني باللينك الجديد."); return; }
  await sendLong(env, chatId, fmtBridge(op, res.r));
}

async function handleLink(env, chatId, arg) {
  const u = (arg || "").trim();
  const ok = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(u) || u === `${SITE_BASE}/fake-bridge`;
  if (!ok) { await sendMsg(env, chatId, "ابعت /link ومعاه لينك الـ Web app اللي بينتهي بـ /exec"); return; }
  await env.BOT_STATE.put(`link:${chatId}`, u);
  const res = await bridgeCall(env, chatId, "drive", { n: 1 });
  if (res.err) { await env.BOT_STATE.delete(`link:${chatId}`); await sendMsg(env, chatId, "اللينك ده مردش صح. اتأكد إنك عملت Deploy كـ Web app والوصول Anyone."); return; }
  await sendMsg(env, chatId, "اتربط. جرب /drive أو /mail");
}

// ----------------------------------------------------------------- menu

const newConvId = () => "c" + Date.now().toString(36).slice(-6) + Math.random().toString(36).slice(2, 4);
async function ensureConv(env, chatId, st) {
  if (!st.cur) {
    st.cur = newConvId();
    const seed = (st.history || []).filter((h) => h && h.content).map((h) => ({ r: h.role === "user" ? "u" : "a", x: String(h.content).slice(0, 2000), t: Date.now() }));
    if (env.CHAT) await chatStub(env, chatId).fetch("https://do/cv/new", { method: "POST", body: JSON.stringify({ id: st.cur, seed }) }).catch(() => {});
    await putState(env, chatId, st);
  }
  CUR.set(String(chatId), st.cur);
}
const doj = (env, chatId, path, body) => chatStub(env, chatId).fetch("https://do" + path, body ? { method: "POST", body: JSON.stringify(body) } : undefined).then((r) => r.json()).catch(() => null);
function dstr(ms) { return new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", day: "numeric", month: "short" }).format(new Date(ms)); }
async function autoTitle(env, chatId, id, log) {
  const firstU = (log.find((l) => l.r === "u") || {}).x || "محادثة";
  let t = "";
  try {
    const ex = log.slice(0, 4).map((l) => (l.r === "u" ? "المستخدم: " : "إرث: ") + l.x.slice(0, 200)).join("\n");
    t = await Promise.race([complete(env, [{ role: "user", content: "اكتب عنوان قصير جداً (2 لـ 5 كلمات) بالعربي للمحادثة دي، العنوان بس من غير علامات ترقيم ولا شرح:\n" + ex }], { maxTokens: 30 }), new Promise((_, rj) => setTimeout(() => rj(new Error("t")), 6000))]);
    t = t.replace(/["'«»*#\n]/g, "").trim().slice(0, 32);
  } catch {}
  if (!t || t.length < 2) t = firstU.replace(/^\[[^\]]*\]\s*/, "").slice(0, 28).trim() || "محادثة";
  await doj(env, chatId, "/cv/title", { id, title: t });
  return t;
}
async function showHistory(env, chatId, st) {
  let idx = (await doj(env, chatId, "/cv/index")) || [];
  idx = idx.filter((e) => e.n > 0).sort((a, b) => b.upd - a.upd).slice(0, 12);
  if (!idx.length) { await sendMsg(env, chatId, "السجل فاضي لسه. محادثاتك بتتحفظ هنا تلقائياً وتقدر ترجعلها أي وقت.", { inline_keyboard: [[{ text: "➕ محادثة جديدة", callback_data: "m:newc" }]] }); return; }
  for (const e of idx.filter((x) => !x.title).slice(0, 5)) {
    const g = await doj(env, chatId, "/cv/get?id=" + e.id);
    if (g && g.log && g.log.length) e.title = await autoTitle(env, chatId, e.id, g.log);
  }
  const rows = idx.map((e) => [
    { text: (st.cur === e.id ? "✅ " : "") + (e.title || "محادثة") + " · " + dstr(e.upd), callback_data: "m:ho:" + e.id },
    { text: "📄", callback_data: "m:hx:" + e.id },
    { text: "🗑", callback_data: "m:hd:" + e.id },
  ]);
  rows.push([{ text: "➕ محادثة جديدة", callback_data: "m:newc" }, { text: "🧹 مسح الحالية", callback_data: "m:clear" }]);
  await sendMsg(env, chatId, "🕘 السجل: اضغط على محادثة عشان ترجعلها وتكمل، 📄 لتصديرها كملف، 🗑 لحذفها نهائياً.", { inline_keyboard: rows });
}
async function newConversation(env, chatId, st, title) {
  st.cur = newConvId(); st.history = []; st.summary = ""; st.section = null;
  if (env.CHAT) await doj(env, chatId, "/cv/new", { id: st.cur });
  if (title) await doj(env, chatId, "/cv/title", { id: st.cur, title: title.slice(0, 32) });
  await putState(env, chatId, st);
  CUR.set(String(chatId), st.cur);
}
async function openConv(env, chatId, st, id) {
  const g = await doj(env, chatId, "/cv/get?id=" + id);
  if (!g || !g.meta) { await sendMsg(env, chatId, "المحادثة دي مش موجودة."); return; }
  st.cur = id; st.section = null; st.summary = "";
  st.history = g.log.slice(-MAX_HISTORY).map((l) => ({ role: l.r === "u" ? "user" : "assistant", content: l.x }));
  await putState(env, chatId, st);
  CUR.set(String(chatId), id);
  const last = g.log.slice(-2).map((l) => (l.r === "u" ? "إنت: " : "إرث: ") + l.x.slice(0, 220)).join("\n\n");
  await sendLong(env, chatId, `📂 رجعت لمحادثة «${g.meta.title || "محادثة"}»، كمّل من هنا:\n\n${last}`);
}
async function sendTextFile(env, chatId, name, text) {
  if (env.__app && env.__cap && await appStore(env, chatId, new TextEncoder().encode("\ufeff" + text).buffer, name, "doc", name, "text/plain; charset=utf-8")) return true;
  if (env.__cap && !env.__app) { env.__cap.push({ method: "sendDocument", body: { caption: name + " (" + text.length + ")" } }); return true; }
  const fd = new FormData();
  fd.append("chat_id", String(chatId));
  fd.append("document", new Blob(["\ufeff" + text], { type: "text/plain" }), name);
  const r = await fetch(`${TG}${env.BOT_TOKEN}/sendDocument`, { method: "POST", body: fd });
  const j = await r.json().catch(() => ({}));
  if (env.__cap && j.ok) env.__cap.push({ method: "sendDocument", body: { media: true, caption: name }, m: extractMedia(j.result) });
  if (j.ok && j.result && CUR.has(String(chatId)) && env.CHAT) await chatStub(env, chatId).fetch("https://do/ids/add", { method: "POST", body: JSON.stringify({ id: CUR.get(String(chatId)), ids: [j.result.message_id] }) }).catch(() => {});
  return !!j.ok;
}
async function exportConv(env, chatId, id) {
  const g = await doj(env, chatId, "/cv/get?id=" + id);
  if (!g || !g.meta || !g.log.length) { await sendMsg(env, chatId, "المحادثة دي فاضية أو اتحذفت."); return; }
  const f = (t) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", dateStyle: "short", timeStyle: "short" }).format(new Date(t));
  const txt = `${g.meta.title || "محادثة"}\nبدأت: ${f(g.meta.ts)}\n${"=".repeat(30)}\n\n` + g.log.map((l) => `[${f(l.t)}] ${l.r === "u" ? "إنت" : "إرث"}:\n${l.x}\n`).join("\n");
  const nm = (g.meta.title || "chat").replace(/[^\w\u0600-\u06FF ]/g, "").trim().replace(/\s+/g, "_").slice(0, 30) || "chat";
  await sendTextFile(env, chatId, `${nm}.txt`, txt);
}
async function clearConv(env, chatId, st, destroy, msgId) {
  const cur = st.cur;
  let ids = cur ? (await doj(env, chatId, "/ids/take?id=" + cur)) || [] : [];
  if (msgId) ids.push(msgId);
  ids = [...new Set(ids)].filter((x) => Number.isInteger(x));
  let tried = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100); tried += batch.length;
    await tg(env, "deleteMessages", { chat_id: chatId, message_ids: batch }).catch(() => {});
  }
  if (destroy && cur) await doj(env, chatId, "/cv/del?id=" + cur);
  st.cur = null; st.history = []; st.summary = ""; st.section = null;
  await putState(env, chatId, st);
  CUR.delete(String(chatId));
  await sendMsg(env, chatId, destroy ? "تمام ✅ مسحت الرسايل وحذفت المحادثة نهائياً. ابدأ من جديد." : `تمام ✅ مسحت رسايل المحادثة من الشات وحفظتها في السجل (/history) تقدر ترجعلها أي وقت.\nملحوظة: تليجرام مبيسمحش بمسح رسايل أقدم من 48 ساعة، وممكن تفضل ظاهرة.`);
}
function doorKb() { return { inline_keyboard: [[{ text: "✨ افتح إرث", web_app: { url: APP_URL } }]] }; }
function menuKb(env) {
  const B = (t, d) => ({ text: t, callback_data: "m:" + d });
  const rows = [
    [B("💬 كلام", "chat"), B("🖼 صورة من وصف", "image")],
    [B("📄 PDF", "pdf"), B("📊 إكسل", "xlsx")],
    [B("📝 وورد", "docx"), B("🌐 موقع", "site")],
    [B("🎬 فيديو من صورك", "montage"), B("💻 كود", "code")],
    [B("✏️ تعديل صورة", "edit"), B("🎨 ستيكرات", "stickers")],
    [B("🕘 السجل", "hist"), B("➕ محادثة جديدة", "newc")],
    [B("🧹 مسح المحادثة", "clear")],
  ];
  if (env.TAVILY_API_KEY) rows.splice(1, 0, [B("🔍 بحث في النت", "search")]);
  return { inline_keyboard: rows };
}

function againKb(section) {
  return { inline_keyboard: [[{ text: "حاجة تانية", callback_data: `m:${section}` }, { text: "🏠 القائمة", callback_data: "m:menu" }]] };
}

async function handleCallback(env, cb) {
  const cbId = cb.id;
  const chatId = cb.message?.chat?.id || cb.from?.id;
  const data = cb.data || "";
  if (!cbId || chatId == null || !data.startsWith("m:")) {
    if (cbId) await tg(env, "answerCallbackQuery", { callback_query_id: cbId }).catch(() => {});
    return;
  }
  const st = await getState(env, chatId);
  if (st.cur) CUR.set(String(chatId), st.cur);
  const action = data.slice(2);
  await tg(env, "answerCallbackQuery", { callback_query_id: cbId }).catch(() => {});
  const msgId = cb.message?.message_id;
  if (action === "mem:wipe") { await memWipe(env, chatId, st); await sendMsg(env, chatId, "مسحت كل حاجة كنت فاكرها عنك ✅"); return; }
  if (action === "mem:no") { await sendMsg(env, chatId, "تمام، سيبت كل حاجة زي ما هي."); return; }
  if (action.startsWith("ag:")) { await agentCallback(env, chatId, st, action.slice(3)); await putState(env, chatId, st); return; }
  if (action === "clear") { await sendMsg(env, chatId, "أمسح المحادثة دي من الشات؟ هتتحفظ في السجل ومش هتضيع، أو تقدر تحذفها نهائياً.", { inline_keyboard: [[{ text: "🧹 امسح من الشات واحفظها", callback_data: "m:clearyes" }], [{ text: "🗑 احذفها نهائياً", callback_data: "m:cleardel" }, { text: "إلغاء", callback_data: "m:clearno" }]] }); return; }
  if (action === "clearyes") { await clearConv(env, chatId, st, false, msgId); return; }
  if (action === "cleardel") { await clearConv(env, chatId, st, true, msgId); return; }
  if (action === "clearno") { await sendMsg(env, chatId, "تمام، سيبتها زي ما هي."); return; }
  if (action.startsWith("cw:") || action.startsWith("cx:")) {
    const crm = (await getState(env, chatId)).crm; const d = crm && crm.d.find((x) => x.id === action.slice(3));
    if (d) { d.st = action[1] === "w" ? "won" : "lost"; st.crm = crm; await putState(env, chatId, st); await sendMsg(env, chatId, d.st === "won" ? `مبروك 🎉 اتقفلت «${d.what || d.who}»${d.comm ? " · عمولتك " + fmtN(d.comm) : ""}` : `اتقفلت كخسارة «${d.what || d.who}»`); }
    await showDeals(env, chatId, st); return;
  }
  if (action === "newc" || action === "side") { await newConversation(env, chatId, st); await sendMsg(env, chatId, "فتحت محادثة جديدة ✨ القديمة محفوظة في /history"); return; }
  if (action === "chats" || action === "hist") { await showHistory(env, chatId, st); return; }
  if (action.startsWith("ho:")) { await openConv(env, chatId, st, action.slice(3)); return; }
  if (action.startsWith("hx:")) { await exportConv(env, chatId, action.slice(3)); return; }
  if (action.startsWith("hd:")) { await sendMsg(env, chatId, "أحذف المحادثة دي نهائياً من السجل؟ مش هتقدر ترجعها.", { inline_keyboard: [[{ text: "🗑 احذف", callback_data: "m:hdy:" + action.slice(3) }, { text: "إلغاء", callback_data: "m:clearno" }]] }); return; }
  if (action.startsWith("hdy:")) {
    const id = action.slice(4);
    await doj(env, chatId, "/cv/del?id=" + id);
    if (st.cur === id) { st.cur = null; st.history = []; await putState(env, chatId, st); CUR.delete(String(chatId)); }
    await sendMsg(env, chatId, "اتحذفت ✅"); await showHistory(env, chatId, st); return;
  }
  if (action === "menu") {
    st.section = null; await putState(env, chatId, st);
    await sendMsg(env, chatId, MENU_TEXT, menuKb(env));
    return;
  }
  if (action === "chat") {
    st.section = "chat"; await putState(env, chatId, st);
    await sendMsg(env, chatId, SECTION_PROMPTS.chat);
    return;
  }
  const map = { search: "search", image: "image", edit: "edit", pdf: "pdf", xlsx: "xlsx", docx: "docx", stickers: "stickers", site: "site", montage: "montage", code: "code" };
  if (map[action]) {
    st.section = map[action]; await putState(env, chatId, st);
    await sendMsg(env, chatId, SECTION_PROMPTS[map[action]]);
    return;
  }
}

// ----------------------------------------------------------------- routing

// returns reply text to send, or null when a handler already answered
function cairoNow() {
  return new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", dateStyle: "full", timeStyle: "short" }).format(new Date());
}

function whenText(at) {
  const f = (o, d) => new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", ...o }).format(d);
  const d = new Date(at);
  const day = (x) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(x);
  const diff = Math.round((new Date(day(d)) - new Date(day(new Date()))) / 86400e3);
  const tm = f({ hour: "numeric", minute: "2-digit", hour12: true }, d);
  const dn = diff <= 0 ? "النهاردة" : diff === 1 ? "بكرة" : "يوم " + f({ weekday: "long", day: "numeric", month: "long" }, d);
  return `${dn} الساعة ${tm}`;
}
async function handleReminder(env, chatId, text) {
  let j;
  try {
    const out = await complete(env, [{ role: "user", content: `الوقت دلوقتي في القاهرة: ${cairoNow()}.\nالمستخدم طلب تذكير: "${text}"\nرجّع JSON بس من غير أي كلام تاني: {"minutes_from_now": رقم صحيح (كام دقيقة من دلوقتي لحد وقت التذكير)، "text": "نص التذكير باختصار بالعامية"}. لو الوقت مش واضح خلي minutes_from_now = 0.` }], { maxTokens: 300 });
    j = JSON.parse(out.match(/\{[\s\S]*\}/)[0]);
  } catch { j = null; }
  const m = j && Math.round(Number(j.minutes_from_now));
  if (!j || !m || m < 1 || m > 60 * 24 * 60 || !j.text) {
    await sendMsg(env, chatId, "قولي إمتى بالظبط؟ مثلاً: «فكرني بعد ساعة أكلم أحمد» أو «فكرني بكرة 9 الصبح أدفع الفاتورة».");
    return;
  }
  const at = Date.now() + m * 60000;
  const r = await chatStub(env, chatId).fetch("https://do/remind/add", { method: "POST", body: JSON.stringify({ at, chat: chatId, text: String(j.text).slice(0, 300) }) }).then((x) => x.json()).catch(() => ({ error: "x" }));
  if (r.error) { await sendMsg(env, chatId, r.error === "full" ? "عندك 20 تذكير شغالين، استنى لما بعضهم يخلص." : ERROR_TEXT); return; }
  await sendMsg(env, chatId, `تمام ✅ هفكرك ${whenText(at)}: ${j.text}`);
}

async function llmToken(env, exp) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.WEBHOOK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode("llmcode:" + exp));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function handleAnalyze(env, chatId, st, file, request) {
  const exp = Date.now() + 15 * 60e3;
  const ok = await dispatchDocJob(env, chatId, "analyze", JSON.stringify({ file_id: file.file_id, name: file.name, request: request.slice(0, 600), dash: /(داشبورد|dashboard|لوحة (بيانات|تحكم)|لوحة معلومات)/i.test(request), exp, tok: await llmToken(env, exp), api: "https://erth-bot.erth-bot.workers.dev/llm/code" }));
  const ack = await sendMsg(env, chatId, ok ? "بحلل الملف… ⏳ هيوصلك الرد والملفات هنا خلال دقيقة أو اتنين." : ERROR_TEXT);
  if (ok) await noteAck(env, chatId, ack);
}

// ----------------------------------------------------------------- agent mode
const AG_MAX_STEPS = 14, AG_BUDGET_MS = 60000;
const AG_SYS = "You are Erth's autonomous task agent for an Egyptian real estate / construction professional. Achieve the user's goal by choosing tools one step at a time. Output ONE JSON object only, no prose, no code fences.\n" +
  'Either {"tool":"<name>","args":{...},"why":"<5-10 words in Egyptian Arabic>"} or {"final":"<final answer in Egyptian Arabic, concise, with the real findings>"}.\n' +
  "Tools:\n" +
  '- search {"q":"query"}: web search, returns titles, snippets, urls.\n' +
  '- read {"url":"https://..."}: read one web page as text.\n' +
  '- calc {"expr":"arithmetic, digits and + - * / ( ) % only"}: exact math.\n' +
  '- doc {"kind":"pdf|xlsx|docx","brief":"full Arabic description of the file"}: builds a file and delivers it to the user (takes about a minute, runs in the background).\n' +
  '- site {"brief":"Arabic description of the site"}: builds a website with a public link. Needs the user\'s approval first, the system asks him.\n' +
  '- remind {"text":"reminder with the time, in Arabic, e.g. فكرني بكرة 9 الصبح أدفع الفاتورة"}: sets a reminder.\n' +
  '- ask {"q":"one short question in Arabic"}: ask the user only if a missing detail blocks the goal and cannot be found.\n' +
  "Rules: never repeat an identical tool call. Search first, then read the best 1-2 pages when you need details. Use calc for any arithmetic. Only state facts that appear in tool results, and say plainly when something could not be found or a tool failed. Do not invent prices, numbers or links. Finish as soon as the goal is met, within " + AG_MAX_STEPS + " steps.";

function agKey(env, chatId) { return "agent:" + chatId + ":" + (env.__cid || "t"); }
async function agLoad(env, chatId) { try { return JSON.parse((await env.BOT_STATE.get(agKey(env, chatId))) || "null"); } catch { return null; } }
async function agSave(env, chatId, a) { await env.BOT_STATE.put(agKey(env, chatId), JSON.stringify(a), { expirationTtl: 2 * 86400 }); }

function agSafeCalc(expr) {
  const e = String(expr || "").replace(/،/g, "").replace(/\^/g, "**").replace(/×/g, "*").replace(/÷/g, "/");
  if (!/^[0-9+\-*/().%\s*]+$/.test(e) || e.length > 200) throw new Error("bad expr");
  const v = Function('"use strict";return (' + e + ")")();
  if (typeof v !== "number" || !isFinite(v)) throw new Error("bad result");
  return String(Math.round(v * 1e6) / 1e6);
}

async function agTool(env, chatId, st, tool, args) {
  args = args && typeof args === "object" ? args : {};
  if (tool === "search") {
    if (!env.TAVILY_API_KEY) return "البحث مش متاح دلوقتي.";
    const r = await tavily(env, String(args.q || "").slice(0, 300));
    return (r || []).slice(0, 5).map((x) => `${x.title}: ${String(x.content || "").slice(0, 320)} (${x.url})`).join("\n") || "مفيش نتايج.";
  }
  if (tool === "read") {
    const u = String(args.url || "");
    if (!/^https?:\/\/[^\s]+$/.test(u)) throw new Error("bad url");
    const t = await jinaFetch(u);
    return t ? t.slice(0, 3500) : "مقدرتش أقرا الصفحة دي.";
  }
  if (tool === "calc") return agSafeCalc(args.expr);
  if (tool === "doc") {
    const kind = ["pdf", "xlsx", "docx"].includes(args.kind) ? args.kind : "pdf";
    await handleDocument(env, chatId, st, kind, String(args.brief || "").slice(0, 900), true);
    return "اتبعت للتنفيذ في الخلفية، الملف هيوصل لوحده.";
  }
  if (tool === "site") { await handleSite(env, chatId, st, String(args.brief || "").slice(0, 900), true); return "الموقع اتبعت للتنفيذ، اللينك هيوصل لوحده."; }
  if (tool === "remind") { await handleReminder(env, chatId, String(args.text || "").slice(0, 300)); return "التذكير اتسجّل."; }
  throw new Error("unknown tool");
}

function agHist(a) {
  const n = a.steps.length;
  return a.steps.map((s, i) => `#${i + 1} ${s.tool} ${JSON.stringify(s.args).slice(0, 300)}\n=> ${String(s.res).slice(0, i >= n - 6 ? 1400 : 250)}`).join("\n\n");
}
const AG_LABEL = { search: "بدوّر", read: "بقرا صفحة", calc: "بحسب", doc: "بجهّز ملف", site: "بجهّز موقع", remind: "بسجّل تذكير" };
const AG_KB = (rows) => ({ inline_keyboard: rows.map((r) => r.map(([t, d]) => ({ text: t, callback_data: d }))) });

async function agentRun(env, chatId, st, a) {
  const t0 = Date.now();
  a.status = "run";
  while (a.steps.length < AG_MAX_STEPS) {
    if (Date.now() - t0 > AG_BUDGET_MS) {
      await agSave(env, chatId, a);
      await sendMsg(env, chatId, `لسه شغال على المهمة (خلصت ${a.steps.length} خطوة)، كمّل؟`, AG_KB([[["كمّل", "m:ag:go"], ["وقّف", "m:ag:stop"]]]));
      return;
    }
    const msgs = [{ role: "system", content: AG_SYS }, { role: "user", content: "Goal: " + a.goal + (a.notes ? "\nUser answers/notes: " + a.notes : "") + "\n\nSteps so far:\n" + (a.steps.length ? agHist(a) : "(none)") + "\n\nStep " + (a.steps.length + 1) + " of " + AG_MAX_STEPS + ". Prefer the most recent figures. Do NOT repeat similar searches: after 2 searches and 1 read, use calc if numbers are needed and then give the final answer (state any uncertainty honestly)." + (a.steps.length >= 6 ? " You have enough material: give the final answer NOW." : "") + "\n\nNext JSON:" }];
    let j = null;
    for (let k = 0; k < 2 && !j; k++) {
      try {
        const out = await complete(env, k ? msgs.concat([{ role: "user", content: "Invalid. Reply with ONE valid JSON object only." }]) : msgs, { task: "strong", maxTokens: 1500, noDate: false });
        const m = out.match(/\{[\s\S]*\}/); const o = m && JSON.parse(m[0]);
        if (o && (typeof o.final === "string" || (typeof o.tool === "string" && AG_LABEL[o.tool] || o.tool === "ask"))) j = o;
      } catch (e) { console.log("agent llm: " + String(e.message).slice(0, 80)); a.err = String(e.message).slice(0, 150); }
    }
    if (!j) { await agSave(env, chatId, a); await sendMsg(env, chatId, "تعطّلت في الخطوة دي. اضغط كمّل أو وقّف.", AG_KB([[["كمّل", "m:ag:go"], ["وقّف", "m:ag:stop"]]])); return; }
    if (typeof j.final === "string") {
      a.status = "done"; await agSave(env, chatId, a);
      await sendLong(env, chatId, j.final.slice(0, 3500));
      return;
    }
    if (j.tool === "ask") {
      a.status = "wait"; await agSave(env, chatId, a); st.agentWait = true; await putState(env, chatId, st);
      await sendMsg(env, chatId, String((j.args && j.args.q) || "محتاج تفصيلة منك قبل ما أكمّل؟").slice(0, 400));
      return;
    }
    const key = j.tool + JSON.stringify(j.args || {});
    if (a.steps.some((s) => s.tool + JSON.stringify(s.args) === key)) { a.steps.push({ tool: j.tool, args: j.args || {}, res: "(duplicate call, use the earlier result or finish)" }); continue; }
    if (j.tool === "site") {
      a.status = "approve"; a.pending = { tool: "site", args: j.args || {} }; await agSave(env, chatId, a);
      await sendMsg(env, chatId, "عايز أعمل موقع بلينك عام (أي حد معاه اللينك يقدر يفتحه):\n" + String((j.args && j.args.brief) || "").slice(0, 400) + "\n\nأنفّذ؟", AG_KB([[["أيوه نفّذ", "m:ag:ok"], ["لأ", "m:ag:no"]]]));
      return;
    }
    await sendMsg(env, chatId, (AG_LABEL[j.tool] || "بشتغل") + (j.why ? ": " + String(j.why).slice(0, 80) : ""));
    let res;
    try { res = await agTool(env, chatId, st, j.tool, j.args); } catch (e) { res = "فشلت الأداة: " + String(e.message).slice(0, 120); }
    a.steps.push({ tool: j.tool, args: j.args || {}, res });
    await agSave(env, chatId, a);
  }
  a.status = "done"; await agSave(env, chatId, a);
  const sum = await complete(env, [{ role: "system", content: "Summarize in Egyptian Arabic, concisely, what was found and done for the goal, from the steps. Only state facts from the steps; say what is missing." }, { role: "user", content: "Goal: " + a.goal + "\n\n" + agHist(a) }], { task: "strong", maxTokens: 1200 }).catch(() => "وصلت لأقصى عدد خطوات. اللي لقيته موجود في الخطوات فوق.");
  await sendLong(env, chatId, sum.slice(0, 3500));
}

async function handleAgent(env, chatId, st, goal) {
  if (goal && String(goal).trim() && !(await quotaOk(env, chatId, "agent"))) return;
  goal = String(goal || "").trim().slice(0, 1500);
  if (!goal) { st.section = "agent"; await putState(env, chatId, st); await sendMsg(env, chatId, SECTION_PROMPTS.agent); return; }
  const a = { goal, steps: [], notes: "", status: "run", pending: null, t: Date.now() };
  await agSave(env, chatId, a);
  await sendMsg(env, chatId, "تمام، ماشي على المهمة. هبلغك بكل خطوة.");
  await agentRun(env, chatId, st, a);
}

async function agentCallback(env, chatId, st, act) {
  const a = await agLoad(env, chatId);
  if (!a) { await sendMsg(env, chatId, "مفيش مهمة شغالة في المحادثة دي."); return; }
  if (act === "stop" || act === "no") {
    if (act === "no" && a.pending) a.steps.push({ tool: a.pending.tool, args: a.pending.args, res: "المستخدم رفض التنفيذ. كمّل من غيره أو اختم." });
    a.pending = null; a.status = act === "stop" ? "done" : "run"; await agSave(env, chatId, a);
    if (act === "stop") { await sendMsg(env, chatId, "وقفت المهمة."); return; }
    await agentRun(env, chatId, st, a); return;
  }
  if (act === "ok" && a.status === "approve" && a.pending) {
    const p = a.pending; a.pending = null; a.status = "run";
    await sendMsg(env, chatId, "تمام، بنفّذ.");
    let res; try { res = await agTool(env, chatId, st, p.tool, p.args); } catch (e) { res = "فشلت الأداة: " + String(e.message).slice(0, 120); }
    a.steps.push({ tool: p.tool, args: p.args, res }); await agSave(env, chatId, a);
    await agentRun(env, chatId, st, a); return;
  }
  if (act === "go" && a.status !== "done" && a.status !== "approve") { await agentRun(env, chatId, st, a); return; }
  await sendMsg(env, chatId, "المهمة دي خلصت أو مستنية قرار تاني.");
}

async function routePlainText(env, chatId, st, text, opts) {
  if (st.agentWait && !(text || "").startsWith("/")) {
    st.agentWait = false; await putState(env, chatId, st);
    const a = await agLoad(env, chatId);
    if (a && a.status === "wait") { a.notes = (a.notes ? a.notes + "\n" : "") + String(text).slice(0, 600); a.status = "run"; await agentRun(env, chatId, st, a); await putState(env, chatId, st); return null; }
  }
  if (st.pendingFile && !(opts && opts.voice)) {
    const pf = st.pendingFile; st.pendingFile = null;
    if (Date.now() - pf.at < 15 * 60e3) { await handleAnalyze(env, chatId, st, pf, text); await putState(env, chatId, st); return null; }
    await putState(env, chatId, st);
  }
  if (env.__cid && env.CHAT && text.length < 30 && /^(فين|فين الملف|فين النتيجة|وصلت|وصل|خلص|خلصت|لسه|لسا|اتأخر|اتاخر|ايه الاخبار|إيه الأخبار|ايه اللي حصل)\s*[؟?!]*\s*(يا (صاحبي|ايرث|إرث))?\s*$/.test(text.trim())) {
    const jl = ((await doj(env, chatId, "/job/list")) || []).filter((j) => j.cid === env.__cid).sort((x, y) => (y.t0 || 0) - (x.t0 || 0));
    const run = jl.find((j) => j.st === "run");
    if (run) { const mins = Math.max(0, Math.round((Date.now() - (run.t0 || Date.now())) / 60000)); await sendMsg(env, chatId, mins < 1 ? "لسه شغال عليه من أقل من دقيقة ⏳ هيظهرلك هنا أول ما يخلص." : `لسه شغال عليه بقاله ${mins} دقيقة ⏳ هيظهرلك هنا أول ما يخلص، ولو اتأخر عن 15 دقيقة هقولك إنه فشل.`); return null; }
    if (jl.length) { await sendMsg(env, chatId, "آخر مهمة في المحادثة دي خلصت، النتيجة في الرسالة اللي فوق. لو عايز تعيد المحاولة ابعت الطلب تاني."); return null; }
  }
  if (/^(جرّب|جرب|حاول|حاولي)\s*(تاني|تانى|مرة تانية|مره تانيه)\s*[.!؟?]*$/.test(text.trim())) {
    const lr = await env.BOT_STATE.get(`lastreq:${chatId}:${env.__cid || ""}`);
    if (lr) { await handleSite(env, chatId, st, lr, false); await putState(env, chatId, st); return null; }
  }
  const section = st.section;
  if (section) { st.section = null; }
  if (!["edit", "montage", "stickers"].includes(section)) st.section = null;
  switch (section) {
    case "agent": await handleAgent(env, chatId, st, text); await putState(env, chatId, st); return null;
    case "search": await handleSearch(env, chatId, st, text, true); await putState(env, chatId, st); return null;
    case "edit":
      if (st.editPhoto) { await handleEdit(env, chatId, st, st.editPhoto, text); st.editPhoto = null; }
      else { st.section = "edit"; await sendMsg(env, chatId, SECTION_PROMPTS.edit); }
      await putState(env, chatId, st); return null;
    case "image": await handleImagine(env, chatId, st, text, true); await putState(env, chatId, st); return null;
    case "pdf": case "xlsx": case "docx": await handleDocument(env, chatId, st, section, text, true); await putState(env, chatId, st); return null;
    case "poem": await handlePoem(env, chatId, st, text); await putState(env, chatId, st); return null;
    case "site": await handleSite(env, chatId, st, text, true); await putState(env, chatId, st); return null;
    case "montage": await sendMsg(env, chatId, "ابعت الصور نفسها مش كلام — من 2 لـ 10 صور — ولما تخلص /done"); return null;
    case "code": await handleCode(env, chatId, st, text, true); await putState(env, chatId, st); return null;
    default: break;
  }
  if (!(opts && opts.voice) && !text.startsWith("/") && text.length < 600 && DEV_RE.test(text) && /(الصفحة|الصفحه|الموقع|صفحة|موقع|زرار|قسم|الصور|اللون|الألوان|الالوان)/.test(text)) {
    try { const ls = await env.BOT_STATE.get(`lastsite:${chatId}:${env.__cid || ""}`); if (ls) { await handleSite(env, chatId, st, text, false); await putState(env, chatId, st); return null; } } catch {}
  }
  if (!(opts && opts.voice)) {
    const it = detectIntent(text);
    if (it) {
      if (it.kind === "code") { await handleCode(env, chatId, st, text.replace(/^(اكتبلي|اكتب)\s+/, ""), false); return null; }
      if (it.kind === "listing") { await handleListing(env, chatId, st, text); return null; }
      if (it.kind === "slash") { await handleMessage(env, { chat: { id: chatId }, text: it.arg, _nolog: true }); return null; }
      if (it.kind === "crmc") { await crmClient(env, chatId, st, text); return null; }
      if (it.kind === "crmu") { await crmUpdate(env, chatId, st, text); return null; }
      if (it.kind === "crmd") { await crmDeal(env, chatId, st, text); return null; }
      if (it.kind === "menu") { await handleCallback(env, { id: "x", data: "m:" + it.arg, message: { chat: { id: chatId } }, from: { id: chatId } }); return null; }
      if (it.kind === "canned") { await sendMsg(env, chatId, it.arg); return null; }
      if (it.kind === "expense") { await handleExpenseText(env, chatId, st, text); return null; }
      if (it.kind === "contract") { await handleContractText(env, chatId, st, text); return null; }
      if (it.kind === "reply") { await handleReplyDraft(env, chatId, st, text.replace(/^(ردلي على|رد على ده|اكتبلي رد على|ترجم وردلي)\s*[:：]?\s*/, "")); return null; }
      if (it.kind === "quiz") { await handleQuiz(env, chatId, st, text.replace(/^(اختبرني|امتحني|اسألني|عايز اختبار)\s*(في|عن|من)?\s*/, "")); return null; }
      if (it.kind === "link") { await handleLinkExplain(env, chatId, st, text); return null; }
      if (it.kind === "convrecall") { await convRecall(env, chatId, st, text); return null; }
      if (it.kind === "recallq") { await memRecallAnswer(env, chatId, st, it.arg); return null; }
      if (it.kind === "remember") {
        const before = (st.facts || []).length;
        await extractFact(env, st, text);
        await putState(env, chatId, st);
        await sendMsg(env, chatId, (st.facts || []).length > before ? "تمام ✅ حفظتها. تشوف اللي فاكره بـ /memory" : "مفهمتش المعلومة، اكتبها تاني بشكل أوضح 🙏");
        return null;
      }
      if (it.kind === "brief") { await handleMessage(env, { chat: { id: chatId }, text: "/brief " + text }); return null; }
      if (it.kind === "live") {
        let ans = null;
        try { ans = await liveAnswer(it.arg, text); } catch (e) { console.log("live: " + e.message); }
        if (ans) { await sendMsg(env, chatId, ans); await putState(env, chatId, st); return null; }
        // source down: fall through to normal chat/search instead of guessing
        return await chatReply(env, chatId, st, text, opts);
      }
      if (it.kind === "remind") await handleReminder(env, chatId, text);
      else if (it.kind === "site") await handleSite(env, chatId, st, text, false);
      else if (it.kind === "image") await handleImagine(env, chatId, st, it.arg, false);
      else await handleDocument(env, chatId, st, it.kind, text, false);
      await putState(env, chatId, st);
      return null;
    }
  }
  return await chatReply(env, chatId, st, text, opts);
}

// ----------------------------------------------------------------- live Egypt answers (free public APIs, no invented numbers)
const CITIES = [
  ["القاهرة", "Cairo", 30.04, 31.24], ["الاسكندرية", "Alexandria", 31.20, 29.92], ["الإسكندرية", "Alexandria", 31.20, 29.92], ["اسكندرية", "Alexandria", 31.20, 29.92],
  ["الجيزة", "Giza", 30.01, 31.21], ["اسوان", "Aswan", 24.09, 32.90], ["أسوان", "Aswan", 24.09, 32.90], ["الاقصر", "Luxor", 25.69, 32.64], ["الأقصر", "Luxor", 25.69, 32.64],
  ["طنطا", "Tanta", 30.79, 31.00], ["المنصورة", "Mansoura", 31.04, 31.38], ["بورسعيد", "Port Said", 31.27, 32.30], ["السويس", "Suez", 29.97, 32.55],
  ["الاسماعيلية", "Ismailia", 30.59, 32.27], ["الإسماعيلية", "Ismailia", 30.59, 32.27], ["الغردقة", "Hurghada", 27.26, 33.81], ["شرم الشيخ", "Sharm El Sheikh", 27.91, 34.33],
  ["اسيوط", "Asyut", 27.18, 31.18], ["أسيوط", "Asyut", 27.18, 31.18], ["الفيوم", "Faiyum", 29.31, 30.84], ["المنيا", "Minya", 28.11, 30.75], ["الزقازيق", "Zagazig", 30.59, 31.50],
];
function cityIn(t) { for (const c of CITIES) if (t.includes(c[0])) return c; return CITIES[0]; }
const WMO = (c) => c === 0 ? "صافي" : c <= 2 ? "غيم خفيف" : c === 3 ? "غيم" : (c === 45 || c === 48) ? "شبورة" : (c >= 51 && c <= 57) ? "رذاذ" : (c >= 61 && c <= 67) ? "مطر" : (c >= 71 && c <= 77) ? "تلج" : (c >= 80 && c <= 82) ? "زخات مطر" : c >= 95 ? "رعد ومطر" : "متقلب";
function t12(hhmm) { const [h, m] = hhmm.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "ص" : "م"}`; }

async function liveAnswer(kind, text) {
  const c = cityIn(text);
  const f = async (u) => { const r = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error("http " + r.status); return r.json(); };
  if (kind === "prayer") {
    const j = await f(`https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(c[1])}&country=Egypt&method=5`);
    const t = j.data.timings;
    return `مواعيد الصلاة النهاردة في ${c[0]}:\nالفجر ${t12(t.Fajr)}\nالشروق ${t12(t.Sunrise)}\nالضهر ${t12(t.Dhuhr)}\nالعصر ${t12(t.Asr)}\nالمغرب ${t12(t.Maghrib)}\nالعشاء ${t12(t.Isha)}`;
  }
  if (kind === "dollar") {
    const j = await f("https://open.er-api.com/v6/latest/USD");
    const r = j.rates && j.rates.EGP;
    if (!r) throw new Error("no rate");
    return `الدولار النهاردة حوالي ${r.toFixed(2)} جنيه (سعر السوق، البنوك وشركات الصرافة ممكن تفرق شوية).`;
  }
  if (kind === "weather") {
    const j = await f(`https://api.open-meteo.com/v1/forecast?latitude=${c[2]}&longitude=${c[3]}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Africa%2FCairo&forecast_days=1`);
    const d = j.daily;
    return `الجو في ${c[0]} دلوقتي ${Math.round(j.current.temperature_2m)}° والسما ${WMO(j.current.weather_code)}.\nالنهاردة من ${Math.round(d.temperature_2m_min[0])}° لـ ${Math.round(d.temperature_2m_max[0])}°، واحتمال المطر ${d.precipitation_probability_max[0] ?? 0}%.`;
  }
  return null;
}

function liveKind(x) {
  if (/(مواعيد|مواقيت|ميعاد|موعد)\s*(ال)?(صلاه|صلاة)|(الفجر|الضهر|الظهر|العصر|المغرب|العشاء|العشا)\s*(امتى|إمتى|كام|الساعة كام)|اذان|أذان/.test(x)) return "prayer";
  if (/(سعر|بكام|كام)\s*(ال)?دولار|الدولار\s*(النهارد[هة]?|بكام|كام|دلوقتي)/.test(x)) return "dollar";
  if (/(الطقس|الجو)\s*(ايه|إيه|عامل|النهارد[هة]?|دلوقتي|في|عندنا|بكر[هة]?)|حر(ارة)?\s*(ولا|ايه)|هتمطر|مطر(ه|ة)?\s*(النهارد|بكر)/.test(x)) return "weather";
  return null;
}

function parseBriefTime(t) {
  const m = t.match(/(\d{1,2})(?:[:.](\d{2}))?/);
  if (!m) return null;
  let h = Number(m[1]); const mi = Number(m[2] || 0);
  if (h > 23 || mi > 59) return null;
  const pm = /(مساء|بالليل|العصر|الضهر|الظهر|م\b)/.test(t);
  if (pm && h < 12) h += 12;
  if (!pm && h === 12 && /(الصبح|ص\b)/.test(t)) h = 0;
  return { h, m: mi };
}

async function handleLinkExplain(env, chatId, st, text) {
  const url = text.match(/https?:\/\/[^\s]+/)[0].replace(/[)\].,،]+$/, "");
  await typing(env, chatId);
  let page = await jinaFetch(url);
  if (!page || page.length < 200) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; ErthBot)" }, signal: AbortSignal.timeout(12000) });
      if (r.ok) page = (await r.text()).replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 6000);
    } catch (e) { console.log("link direct: " + e.message); }
  }
  if (!page || page.length < 200) { await sendMsg(env, chatId, "مقدرتش أفتح اللينك ده دلوقتي. ابعتلي النص نفسه وأنا ألخصه 🙏"); return; }
  const ask = text.replace(url, "").trim() || "لخصلي الصفحة دي";
  const reply = await complete(env, [
    { role: "system", content: "انت إرث. المستخدم بعتلك لينك وده محتوى الصفحة. جاوبه بالعامية المصرية باختصار ووضوح، اللي في الصفحة بس، وبدون اختراع. لو الصفحة فيها أرقام أو مواعيد أو شروط مهمة اذكرها. لو الصفحة مش فيها اللي بيسأل عنه قول كده." },
    { role: "user", content: `طلبه: ${ask}\n\nمحتوى الصفحة:\n${page}` },
  ], { maxTokens: 900 });
  pushH(st, { role: "user", content: text.slice(0, 300) }, { role: "assistant", content: reply });
  await putState(env, chatId, st);
  await sendLong(env, chatId, reply);
}

function detectIntent(t) {
  const x = t.trim();
  if (/^(اكتبلي|اكتب|اعملي|اعمللي|جهزلي|جهز)\s/.test(x) && /(اعلان|إعلان|بوست|وصف)/.test(x) && /(شقة|شقه|فيلا|محل|ارض|أرض|عقار|وحدة|دوبلكس|مكتب|استوديو|توين هاوس)/.test(x) && x.length < 900) return { kind: "listing" };
  if (/^(عميل جديد|ضيف عميل|سجل عميل|عميلي الجديد)\s*[:：]?\s*\S/.test(x) && x.length < 600) return { kind: "crmc" };
  if (/^(كلمت|كلّمت|كلمنا|اتصلت ب|اتصلت بـ|اتواصلت مع|تواصلت مع|قابلت|ملاحظة على|ملاحظه على|تابع|متابعة|حدث العميل|حدّث العميل|احذف العميل|امسح العميل)\s*[:：]?\s*\S/.test(x) && x.length < 400) return { kind: "crmu" };
  if (/^(صفقة|صفقه|سجل صفقة|سجل صفقه)\s*[:：]?\s*\S/.test(x) && /\d/.test(x) && x.length < 500) return { kind: "crmd" };
  if (/```/.test(x) || (/^(اكتب|اكتبلي|اكتبلى|اعملي|اعمللي|عايز|عاوز|ابني|برمجلي|شغللي|شغل)\s/.test(x) && /(كود|سكربت|سكريبت|برنامج|script|program)/i.test(x) && x.length < 600)) return { kind: "code" };
  if (/^(مسح المحادثة|امسح المحادثة|امسح الشات|ابدأ من جديد|نبدأ من جديد)$/.test(x)) return { kind: "menu", arg: "clear" };
  if (/^(محادثة جانبية|افتح محادثة جانبية|شات جانبي|محادثة جديدة|محادثاتي|المحادثات|السجل|سجل المحادثات)$/.test(x)) return { kind: "menu", arg: /محادثاتي|المحادثات|السجل/.test(x) ? "chats" : "newc" };
  if (/^(الرجوع للأساسية|ارجع للمحادثة الأساسية|ارجع للاساسية)$/.test(x)) return { kind: "menu", arg: "main" };
  if (x.length < 90 && /(موديل|نموذج|مين (اللي )?(عملك|صنعك|صممك|برمجك|مطورك)|عملتك|شغال بإيه|شغال ازاي|بتشتغل بإيه|انت (gpt|chatgpt|gemini|llama|claude|deepseek|qwen)|openai|nvidia|انفيديا|جوجل|بتستخدم (ai|ذكاء|api)|حدود الاستخدام|كوتا)/i.test(x) && /(انت|إنت|بتاع|عملك|صنعك|شغال|موديل|نموذج|بتستخدم|مطورك|برمجك)/.test(x)) return { kind: "canned", arg: "أنا إرث، مساعدك الشخصي 🙂 اتعملت عشان أساعدك في شغلك وحياتك اليومية. جرب تقولي تحتاج إيه." };
  if (/(سعر|اسعار|أسعار|بكام|كام).{0,25}(الدهب|الذهب|عيار|جنيه دهب|البنزين|السولار|بنزين|سولار)/.test(x) && x.length < 100) return { kind: "canned", arg: "مبقدرش أجيبلك سعر الدهب أو البنزين بشكل لحظي موثوق، وماحبش أديك رقم غلط. الأدق تشوفه من موقع الصاغة/شعبة الذهب أو من أسعار المنتجات البترولية الرسمية. تحب أساعدك في حاجة تانية؟" };
  if (/^(اختبرني|امتحني|اسألني|عايز اختبار)\s*$/.test(x)) return { kind: "canned", arg: "اختبار في إيه؟ قولي الموضوع (مثلاً: «اختبرني في تاريخ مصر القديمة») أو ابعتلي النص اللي بتذاكره بعد كلمة «اختبرني من»." };
  if (/(راجع|راجعلي|حلل|حللي|شوفلي|اقرالي)/.test(x.slice(0, 40)) && /(عقد|بنود|إيجار|ايجار)/.test(x) && x.length > 200) return { kind: "contract" };
  if (/^(ردلي على|رد على ده|اكتبلي رد على|ترجم وردلي)/.test(x) && x.length > 20) return { kind: "reply" };
  if (/^(اختبرني|امتحني|اسألني|عايز اختبار)\s*(في|عن|من)?\s*\S/.test(x)) return { kind: "quiz" };
  if (/^(صرفت|دفعت|سجل مصروف|سجلي مصروف|خدت|جبت|اشتريت)\s/.test(x) && /\d/.test(x) && x.length < 120 && !/\?|؟/.test(x)) return { kind: "expense" };
  if (/https?:\/\/\S+/.test(x) && (x.replace(/https?:\/\/\S+/g, "").trim().length < 25 || /(لخص|اشرح|ملخص|ايه ده|إيه ده|يعني ايه|قولي)/.test(x)) && !/(\.(png|jpe?g|gif|mp4|pdf|zip)(\?|$))/i.test(x)) return { kind: "link" };
  if (/(ابعتلي|ابعت لي|عايز|عاوز|فعل)/.test(x) && /(ملخص|brief)/.test(x) && /(كل يوم|يوميا|يومياً|كل صباح)/.test(x) && x.length < 150) return { kind: "brief" };
  if (/^افتكر\s*(إن|ان|أن)\s/.test(x) && x.length < 300) return { kind: "remember" };
  if ((/(فاكر|فاكرة|تفتكر|فاكرين)/.test(x) && /(كنا|اتكلمنا|بنتكلم|بنعمل|عملنا|قلنا|اتفقنا|كنت بقولك|كنت بسألك|شغلنا)/.test(x)) || /(فين وقفنا|وقفنا (فين|عند|على|ع)|وصلنا لفين|كمّل(ي)? (اللي|الي) كنا|كمل (اللي|الي) كنا|نكمل (اللي|الي) كنا|كمل من (اللي|الي) وقفنا|نكمل من فين)/.test(x)) { if (x.length < 220) return { kind: "convrecall" }; }
  { const mq = x.match(/^(تفتكر|فاكر|فاكرة|افتكرلي|فكرني)\s*(إيه|ايه|اي|أي)?\s*(عن|بخصوص)\s+(.{2,80})$/); if (mq && !/^(فكرني)/.test(x) && !/[؟?]\s*.{20,}/.test(x)) return { kind: "recallq", arg: mq[4].replace(/[؟?]+$/, "").trim() }; }
  const lk = liveKind(x);
  if (lk && x.length < 120) return { kind: "live", arg: lk };
  if (/^(فكرني|فكّرني|ذكرني|ذكّرني|نبهني|نبّهني)\s/.test(x) && x.length < 300) return { kind: "remind" };
  if (x.length < 50 && !/(اكتب|اعمل|ازاي|إزاي|\?|؟)/.test(x)) {
    if (/^(ورّ?يني|وريني|اعرض|عرض|شوفلي|هاتلي|ايه|إيه|عايز اشوف|عاوز اشوف)?\s*(كل\s+)?(العملاء|عملائي|عملاء)(\s+بتوعي)?$/.test(x)) return { kind: "slash", arg: "/clients" };
    if (/^(ورّ?يني|وريني|اعرض|عرض|شوفلي|هاتلي|ايه|إيه|عايز اشوف|عاوز اشوف)?\s*(كل\s+)?(الصفقات|صفقاتي|صفقات)(\s+بتوعي)?$/.test(x)) return { kind: "slash", arg: "/deals" };
    if (/^(ورّ?يني|وريني|اعرض|عرض|شوفلي|هاتلي|ايه|إيه|عايز اشوف|عاوز اشوف)?\s*(كل\s+)?(التذكيرات|تذكيراتي)(\s+بتوعي)?$/.test(x)) return { kind: "slash", arg: "/reminders" };
  }
  if (x.length < 8 || x.length > 600) return null;
  const ask = "(?:اعمل|اعملي|اعملّي|اعملى|صمم|صممّي|صمملي|جهز|جهزلي|سوي|ابني|ابنيلي)";
  if (new RegExp("^(?:لو سمحت\\s+|ممكن\\s+)?" + ask + "\\S*\\s+(?:لي\\s+|ليا\\s+)?(?:موقع|صفحة ويب|صفحه ويب|لاندينج)").test(x)) return { kind: "site" };
  const m = x.match(/^(?:ارسم|ارسملي|ارسم لي|ارسمي)\s+(.{4,})/);
  if (m) return { kind: "image", arg: m[1] };
  if (new RegExp("^" + ask + "\\S*\\s+(?:لي\\s+|ليا\\s+)?(?:ملف\\s+)?(?:pdf|PDF|بي دي اف)").test(x)) return { kind: "pdf" };
  if (new RegExp("^" + ask + "\\S*\\s+(?:لي\\s+|ليا\\s+)?(?:ملف\\s+|جدول\\s+)?(?:اكسل|إكسل|excel|Excel|شيت|sheet)").test(x)) return { kind: "xlsx" };
  if (new RegExp("^" + ask + "\\S*\\s+(?:لي\\s+|ليا\\s+)?(?:ملف\\s+)?(?:وورد|word|Word)").test(x)) return { kind: "docx" };
  return null;
}

async function handleMessage(env, msg) {
  const chatId = msg.chat?.id;
  if (chatId == null) return;
  if (env.ALLOWED_CHAT_IDS) {
    const allowed = env.ALLOWED_CHAT_IDS.split(",").map((s) => s.trim());
    if (!allowed.includes(String(chatId))) return;
  }
  const st = await getState(env, chatId);
  await ensureConv(env, chatId, st);
  if (msg.message_id && env.CHAT && !env.__cap) await chatStub(env, chatId).fetch("https://do/ids/add", { method: "POST", body: JSON.stringify({ id: st.cur, ids: [msg.message_id] }) }).catch(() => {});
  const text = (msg.text || "").trim();
  if (text && !msg._nolog) await memAdd(env, chatId, "u", text, env.__app ? "app" : "tg");

  if ((msg.forward_date || msg.forward_origin) && text && !text.startsWith("/") && text.length > 5) { await handleReplyDraft(env, chatId, st, text); return; }

  if (text.startsWith("/")) {
    const [rawCmd, ...rest] = text.split(/\s+/);
    const command = rawCmd.split("@")[0].toLowerCase();
    const argument = rest.join(" ").trim();
    if (command !== "/done" && command !== "/clear" && st.section === "stickers" && command !== "/pack" && command !== "/tg") {
      // sticker session survives only /done /clear /pack /tg
    }
    const EMPTY_SEC = { "/code": "code", "/pdf": "pdf", "/excel": "xlsx", "/xlsx": "xlsx", "/word": "docx", "/docx": "docx", "/site": "site", "/website": "site", "/imagine": "image", "/search": "search", "/poem": "poem", "/قصيدة": "poem", "/agent": "agent", "/مهمة": "agent" };
    if (EMPTY_SEC[command] && !argument && !ADMIN_CMDS.includes(command)) { st.section = EMPTY_SEC[command]; await putState(env, chatId, st); await sendMsg(env, chatId, SECTION_PROMPTS[EMPTY_SEC[command]]); return; }
    if (ADMIN_CMDS.includes(command)) {
      if (isOwner(env, chatId)) { await adminCommand(env, chatId, command, argument); return; }
      await sendMsg(env, chatId, UNKNOWN_TEXT); return;
    }
    switch (command) {
      case "/start": {
        st.section = null;
        const first = !st.welcomed; st.welcomed = true;
        await putState(env, chatId, st);
        await sendMsg(env, chatId, first ? WELCOME_NEW : WELCOME, doorKb()); return;
      }
      case "/help":
        st.section = null; await putState(env, chatId, st);
        await sendMsg(env, chatId, HELP_TEXT, doorKb()); return;
      case "/menu": case "/app": case "/إرث":
        st.section = null; await putState(env, chatId, st);
        await sendMsg(env, chatId, "إرث جاهز. افتح التطبيق 👇", doorKb()); return;
      case "/agent": case "/مهمة": await handleAgent(env, chatId, st, argument); return;
      case "/search": await handleSearch(env, chatId, st, argument, false); return;
      case "/clearchat": case "/مسح": await handleCallback(env, { id: "x", data: "m:clear", message: { chat: { id: chatId } }, from: { id: chatId } }); return;
      case "/history": case "/chats": case "/سجل": case "/المحادثات": await showHistory(env, chatId, st); return;
      case "/side": case "/جانبية": await newConversation(env, chatId, st, argument); await sendMsg(env, chatId, "فتحت محادثة جديدة ✨ القديمة محفوظة في /history"); return;
      case "/rename": { if (!argument || !st.cur) { await sendMsg(env, chatId, "اكتب الاسم: /rename اسم المحادثة"); return; } await doj(env, chatId, "/cv/title", { id: st.cur, title: argument.slice(0, 32) }); await sendMsg(env, chatId, `اتسمت «${argument.slice(0, 32)}» ✅`); return; }
      case "/export": case "/تصدير": { if (!st.cur) { await sendMsg(env, chatId, "مفيش محادثة حالية."); return; } await exportConv(env, chatId, st.cur); return; }
      case "/main": case "/اساسية": await showHistory(env, chatId, st); return;
      case "/clients": case "/عملائي": await showClients(env, chatId, st); return;
      case "/followups": case "/متابعات": case "/متابعاتي": await showFollowups(env, chatId, st); return;
      case "/deals": case "/صفقاتي": await showDeals(env, chatId, st); return;
      case "/rebar": case "/حديد": await sendMsg(env, chatId, rebarCalc(text.replace(/^\S+\s*/, ""))); return;
      case "/expenses": case "/مصاريفي": await showExpenses(env, chatId, st); return;
      case "/clearexpenses": { st.exp = []; await putState(env, chatId, st); await sendMsg(env, chatId, "مسحت كل المصاريف."); return; }
      case "/memory": case "/ذاكرتي": {
        const r = await doj(env, chatId, "/mem/list", {});
        const f = st.facts || [];
        const lines = [];
        if (r) lines.push(`محفوظ عندي ${r.nu || 0} رسالة من كلامك و${(r.fn || 0) + f.length} معلومة.`);
        if (f.length) lines.push("أهم اللي فاكره:\n" + f.map((x, i) => `${i + 1}. ${x}`).join("\n"));
        if (r && (r.facts || []).length) lines.push("معلومات اتجمّعت من كلامك:\n" + r.facts.slice(0, 15).map((x) => "• " + x.f).join("\n"));
        await sendMsg(env, chatId, (lines.join("\n\n") || "لسه مفيش حاجة محفوظة عنك.") + "\n\nللبحث: /تفتكر كلمة. تصفّح وامسح من تطبيق إرث (ذاكرتي). لمسح معلومة: /forget رقمها. لمسح كل حاجة: /forget all");
        return;
      }
      case "/تفتكر": case "/recall": {
        if (!argument) { await sendMsg(env, chatId, "اكتب بعدها الموضوع، مثال: /تفتكر مشروع الساحل"); return; }
        await memRecallAnswer(env, chatId, st, argument); return;
      }
      case "/forget": case "/انسى": {
        if (/^(all|الكل|كله)/i.test(argument)) { await sendMsg(env, chatId, "ده هيمسح كل كلامك المحفوظ وكل المعلومات اللي فاكرها عنك نهائياً. متأكد؟", { inline_keyboard: [[{ text: "أيوه امسح كل حاجة", callback_data: "m:mem:wipe" }, { text: "لأ", callback_data: "m:mem:no" }]] }); return; }
        const n = parseInt(argument, 10);
        if (!n || !st.facts || n < 1 || n > st.facts.length) { await sendMsg(env, chatId, "اكتب رقم المعلومة من /memory، أو /forget all."); return; }
        const gone = st.facts.splice(n - 1, 1)[0]; await putState(env, chatId, st);
        await sendMsg(env, chatId, `نسيت: ${gone} ✅`); return;
      }
      case "/brief": case "/ملخص": {
        const stub = chatStub(env, chatId);
        if (/^(off|وقف|الغي|إلغاء|ايقاف)/i.test(argument)) { await stub.fetch("https://do/brief/set", { method: "POST", body: JSON.stringify({ off: true }) }); await sendMsg(env, chatId, "وقفت الملخص اليومي ✅"); return; }
        const tm = parseBriefTime(argument);
        if (!tm) { await sendMsg(env, chatId, "قولي الساعة كام، مثلاً: /brief 8 الصبح القاهرة\nأو: ابعتلي ملخص كل يوم الساعة 7:30 الصبح\nلإيقافه: /brief off"); return; }
        const city = cityIn(argument)[0];
        await stub.fetch("https://do/brief/set", { method: "POST", body: JSON.stringify({ h: tm.h, m: tm.m, city, chat: chatId }) });
        await sendMsg(env, chatId, `تمام ✅ هبعتلك كل يوم الساعة ${t12(`${tm.h}:${tm.m}`)} (بتوقيت القاهرة): الجو ومواعيد الصلاة وتذكيراتك. المدينة: ${city}. لإيقافه /brief off`);
        return;
      }
      case "/reminders": case "/تذكيراتي": {
        const l = await chatStub(env, chatId).fetch("https://do/remind/list").then((x) => x.json()).catch(() => []);
        const f = whenText;
        await sendMsg(env, chatId, l.length ? "تذكيراتك:\n" + l.sort((a, b) => a.at - b.at).map((r) => `• ${f(r.at)}: ${r.text}`).join("\n") + "\n\nلإلغاء الكل: /clearreminders" : "مفيش تذكيرات شغالة. قولي «فكرني بعد ساعة ...» وأنا أفكرك.");
        return;
      }
      case "/clearreminders": await chatStub(env, chatId).fetch("https://do/remind/clear"); await sendMsg(env, chatId, "مسحت كل التذكيرات ✅"); return;
      case "/edit": case "/تعديل": st.section = "edit"; st.editPhoto = null; await putState(env, chatId, st); await sendMsg(env, chatId, SECTION_PROMPTS.edit); return;
      case "/imagine": case "/صورة": await handleImagine(env, chatId, st, argument, false); return;
      case "/poem": case "/قصيدة": await handlePoem(env, chatId, st, argument); return;
      case "/pdf": await handleDocument(env, chatId, st, "pdf", argument, false); return;
      case "/excel": case "/xlsx": await handleDocument(env, chatId, st, "xlsx", argument, false); return;
      case "/word": case "/docx": await handleDocument(env, chatId, st, "docx", argument, false); return;
      case "/site": case "/website": case "/موقع": await handleSite(env, chatId, st, argument, false); return;
      case "/montage": case "/video": case "/فيديو": {
        st.section = "montage"; await putState(env, chatId, st);
        await sendMsg(env, chatId, SECTION_PROMPTS.montage); return;
      }
      case "/audio": await sendMsg(env, chatId, "ابعتلي فويس نوت عادي وهفهمك وأرد عليك بصوتي 🎤"); return;
      case "/link": if (!isOwner(env, chatId)) { await sendMsg(env, chatId, UNKNOWN_TEXT); return; } await handleLink(env, chatId, argument); return;
      case "/drive": if (!isOwner(env, chatId)) { await sendMsg(env, chatId, UNKNOWN_TEXT); return; } await handleBridge(env, chatId, "drive", argument); return;
      case "/mail": if (!isOwner(env, chatId)) { await sendMsg(env, chatId, UNKNOWN_TEXT); return; } await handleBridge(env, chatId, "mail", argument); return;
      case "/share": {
        await sendMsg(env, chatId, "إرث — مساعد شخصي بالعربي على تليجرام:\n" +
          "بيكلمك بالعامية، يفهم الصور والفويس، يجهز PDF وExcel وWord، يعمل مواقع، " +
          "يعمل فيديو من صورك، ويكتب كود ويشغله. مجاني.\nhttps://t.me/erth_egy_bot");
        return;
      }
      case "/limits": {
        if (isOwner(env, chatId)) { await adminCommand(env, chatId, "/usage", ""); return; }
        await sendMsg(env, chatId, "أي حاجة تطلبها هعملها. لو الخدمة زحمة هقولك تجرب بعد شوية 🙏");
        return;
      }
      case "/code": case "/run": case "/كود": await handleCode(env, chatId, st, argument, false); return;
      case "/mode": {
        const m = MODES[argument];
        if (m) {
          st.mode = m; await putState(env, chatId, st);
          await sendMsg(env, chatId, m === "egyptian" ? "تمام، هتكلم معاك بالمصري 😎" : "حسناً، سأتحدث معك باللغة العربية الفصحى.");
        } else await sendMsg(env, chatId, "اكتب /mode مصري أو /mode فصحى");
        return;
      }
      case "/new": case "/newchat": case "/reset":
        await newConversation(env, chatId, st);
        await sendMsg(env, chatId, "بدأنا محادثة جديدة من الصفر ✨ القديمة محفوظة في /history"); return;
      case "/done": {
        const shots = st.montage || [];
        if (shots.length >= 2) {
          st.montage = []; st.section = null; await putState(env, chatId, st);
          const ok = await dispatchDocJob(env, chatId, "montage", JSON.stringify({ files: shots }));
          await sendMsg(env, chatId, ok ? "بجهز الفيديو… ⏳ هيوصلك هنا خلال دقيقتين." : ERROR_TEXT);
          return;
        }
        const files = st.stickers || [];
        if (!files.length) { await sendMsg(env, chatId, "مفيش صور متجمعة. ابعت صور الأول."); return; }
        st.stickers = []; await putState(env, chatId, st);
        const ok = await dispatchDocJob(env, chatId, "stickers", JSON.stringify({ files }));
        await sendMsg(env, chatId, ok ? "جاري تجهيز الباكدج… ⏳ هيوصلك خلال دقيقة." : ERROR_TEXT);
        return;
      }
      case "/clear":
        st.stickers = []; st.montage = []; await putState(env, chatId, st);
        await sendMsg(env, chatId, "مسحت اللي جمعته. ابعت صور جديدة."); return;
      default:
        await sendMsg(env, chatId, UNKNOWN_TEXT); return;
    }
  }

  if (msg.photo) {
    const caption = (msg.caption || "").trim();
    const best = msg.photo[msg.photo.length - 1];
    if (caption && (st.section === "edit" || EDIT_RE.test(caption))) { st.section = null; await handleEdit(env, chatId, st, best.file_id, caption); await putState(env, chatId, st); return; }
    if (!caption && st.section === "edit") { st.editPhoto = best.file_id; await putState(env, chatId, st); await sendMsg(env, chatId, "استلمت الصورة ✅ عايزني أعدّل فيها إيه؟"); return; }
    if (caption && /(عقد|ايجار|إيجار|بنود|مخاطر|اتأكد|راجع)/.test(caption)) { await handleVision(env, chatId, st, best, caption, CONTRACT_SYS); return; }
    if (caption && /^(سجل|سجلي|مصروف|سجل مصروف)/.test(caption)) { await handleExpensePhoto(env, chatId, st, best); return; }
    if (caption) { await handleVision(env, chatId, st, best, caption); return; }
    if (st.section === "stickers") { await handleStickerMedia(env, chatId, st, msg.photo[msg.photo.length - 1].file_id, "static", ".png"); return; }
    if (st.section === "montage") { await handleMontageMedia(env, chatId, st, msg.photo[msg.photo.length - 1].file_id); return; }
    await handleVision(env, chatId, st, msg.photo[msg.photo.length - 1], "");
    return;
  }
  if (msg.video && st.section === "stickers") { await handleStickerMedia(env, chatId, st, msg.video.file_id, "animated", ".mp4"); return; }
  if ((msg.voice || msg.video_note)) { await handleVoice(env, chatId, st, msg.voice || msg.video_note); return; }
  if (msg.document) {
    const nm = String(msg.document.file_name || "file");
    const okExt = /\.(csv|tsv|xlsx|xlsm|json|txt|docx|pdf|md|dxf)$/i.test(nm);
    const cap = (msg.caption || "").trim();
    if (!okExt || (msg.document.file_size || 0) > 15 * 1024 * 1024) {
      await sendMsg(env, chatId, "بقدر أحلل ملفات CSV وإكسل وJSON وتكست ووورد وPDF وDXF (لحد 15 ميجا). " + (/\.dwg$/i.test(nm) ? "ملفات DWG لازم تتحفظ DXF من الأوتوكاد الأول (SAVEAS ثم DXF)." : "الملف ده مش من دول") + " 🙏");
      return;
    }
    if (!cap) {
      st.pendingFile = { file_id: msg.document.file_id, name: nm, at: Date.now() };
      await putState(env, chatId, st);
      await sendMsg(env, chatId, "استلمت الملف ✅ عايزني أعمل بيه إيه؟ (مثلاً: لخصلي الأرقام، نضّف البيانات، اعملي رسم بياني)");
      return;
    }
    await handleAnalyze(env, chatId, st, { file_id: msg.document.file_id, name: nm }, cap);
    return;
  }
  if (msg.audio) { await sendMsg(env, chatId, "ده ملف صوتي، ابعتهولي كفويس نوت (سجلها من المايك) عشان أقدر أسمعها 🎤"); return; }
  if (!text) return;

  const reply = await routePlainText(env, chatId, st, text);
  if (reply) await sendLong(env, chatId, reply);
}


// ----------------------------------------------------------------- owner-only admin

const ADMIN_CMDS = ["/admin", "/status", "/keys", "/usage", "/probe", "/disable", "/enable", "/addprovider", "/delprovider"];
const SECRET_NAMES = ["GEMINI_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY", "OPENROUTER_API_KEY_2", "CF_API_TOKEN", "TAVILY_API_KEY", "ZAI_API_KEY", "NVIDIA_API_KEY", "MISTRAL_API_KEY", "COHERE_API_KEY", "NOUS_API_KEY"];

function hhmm(t) { return new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit" }).format(new Date(t)); }

async function adminCommand(env, chatId, cmd, arg) {
  const cfg = await loadCfg(env);
  if (cmd === "/admin") {
    await sendMsg(env, chatId, "لوحة المالك (أنت بس اللي بتشوفها):\n" +
      "/status حالة كل مزود\n/probe تجربة حية لكل مزود\n/keys المفاتيح المتوصلة\n/usage الاستهلاك\n" +
      "/disable اسم  /enable اسم\n/addprovider اسم|رابط|موديل  (مزود بدون مفتاح)\n/delprovider اسم\n" +
      "مفاتيح المزودين الجديدة بتتضاف عن طريق الخزنة مش من الشات.");
    return;
  }
  if (cmd === "/keys") {
    await sendMsg(env, chatId, "المفاتيح:\n" + SECRET_NAMES.map((n) => `${env[n] ? "✅" : "▫️"} ${n}`).join("\n"));
    return;
  }
  if (cmd === "/status") {
    const lines = [];
    for (const p of poolFor(env, cfg.extra)) {
      if (cfg.dis.includes(p.id)) { lines.push(`⛔ ${p.id} متعطل`); continue; }
      if (p.key && !env[p.key]) { lines.push(`▫️ ${p.id} مفيش مفتاح`); continue; }
      const c = await coolUntil(env, p.id);
      lines.push(c ? `⏸ ${p.id} راحة لحد ${hhmm(c)}` : `✅ ${p.id}`);
    }
    await sendLong(env, chatId, "حالة المزودين (بالترتيب):\n" + lines.join("\n"));
    return;
  }
  if (cmd === "/probe") {
    await sendMsg(env, chatId, "بجرب كل المزودين… ⏳");
    const msgs = withDate([{ role: "user", content: "قول تمام بس" }]);
    const lines = [];
    for (const p of poolFor(env, cfg.extra)) {
      if (p.key && !env[p.key]) { lines.push(`▫️ ${p.id} مفيش مفتاح`); continue; }
      const t0 = Date.now();
      try { const o = await p.run(env, msgs, 30); lines.push(`${o && o.length > 1 ? "✅" : "⚠️"} ${p.id} ${Date.now() - t0}ms`); }
      catch (e) { lines.push(`❌ ${p.id} ${String(e.message).slice(0, 40)}`); }
    }
    await sendLong(env, chatId, lines.join("\n"));
    return;
  }
  if (cmd === "/usage") {
    const u = await kvUsage(env);
    let cool = 0; for (const p of poolFor(env, cfg.extra)) if (await coolUntil(env, p.id)) cool++;
    let last = ""; try { const j = JSON.parse((await env.BOT_STATE.get("health:last_error")) || "null"); if (j) last = `\nآخر خطأ: ${hhmm(j.t)} ${j.msg}`; } catch {}
    await sendMsg(env, chatId, `الاستهلاك اليوم:\n• كتابات الذاكرة: ${u.kv_writes_today} من ${u.kv_write_limit}\n• مزودين في راحة: ${cool}\n• مزودين معطلين: ${cfg.dis.length}${last}`);
    return;
  }
  if (cmd === "/disable" || cmd === "/enable") {
    const id = arg.trim();
    if (!poolFor(env, cfg.extra).some((p) => p.id === id)) { await sendMsg(env, chatId, "الاسم ده مش موجود. شوفه من /status"); return; }
    const set = new Set(cfg.dis); if (cmd === "/disable") set.add(id); else set.delete(id);
    cfg.dis = [...set];
    await env.BOT_STATE.put("cfg:disabled", JSON.stringify(cfg.dis)); CFG.t = Date.now();
    await sendMsg(env, chatId, cmd === "/disable" ? `اتعطل: ${id}` : `اشتغل تاني: ${id}`);
    return;
  }
  if (cmd === "/addprovider") {
    const [id, url, model] = arg.split("|").map((x) => (x || "").trim());
    if (!/^[a-z0-9_]{2,20}$/i.test(id || "") || !/^https:\/\/\S+\/chat\/completions$/.test(url || "") || !model) {
      await sendMsg(env, chatId, "الصيغة: /addprovider اسم|https://.../v1/chat/completions|اسم الموديل\n(للمزودين اللي بدون مفتاح بس)"); return;
    }
    cfg.extra = cfg.extra.filter((x) => x.id !== id).concat([{ id, url, key: "none", model }]);
    await env.BOT_STATE.put("cfg:extra", JSON.stringify(cfg.extra)); CFG.t = Date.now();
    await sendMsg(env, chatId, `اتضاف ${id}. جربه بـ /probe`);
    return;
  }
  if (cmd === "/delprovider") {
    const id = arg.trim();
    cfg.extra = cfg.extra.filter((x) => x.id !== id);
    await env.BOT_STATE.put("cfg:extra", JSON.stringify(cfg.extra)); CFG.t = Date.now();
    await sendMsg(env, chatId, `اتشال ${id}`);
    return;
  }
}


const APP_URL = "https://erth-bot.erth-bot.workers.dev/app";
const APP_CMDS = new Set(["", "/poem", "/imagine", "/search", "/agent", "/pdf", "/excel", "/word", "/site", "/video", "/code", "/edit", "/history", "/new"]);
async function hmac(keyBytes, msg) {
  const k = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)));
}
async function mintDev(env, chatId, name) {
  const bytes = crypto.getRandomValues(new Uint8Array(32)); const tok = [...bytes].map((x) => x.toString(16).padStart(2, "0")).join("");
  const h = await sha256hex(tok); const lk = "devs:" + chatId;
  let list = []; try { list = JSON.parse((await env.BOT_STATE.get(lk)) || "[]"); } catch {}
  list.push(h); while (list.length > 5) { const o = list.shift(); await env.BOT_STATE.delete("dev:" + o); }
  await env.BOT_STATE.put("dev:" + h, JSON.stringify({ id: String(chatId), name: name || "", t: Date.now() }), { expirationTtl: 180 * 86400 });
  await env.BOT_STATE.put(lk, JSON.stringify(list));
  return tok;
}

async function sha256hex(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
async function appAuth(env, request, url) {
  const adm = request.headers.get("x-admin") === env.WEBHOOK_SECRET && url.searchParams.get("chat_id");
  if (adm) return { id: String(adm), name: "" };
  const dev = request.headers.get("X-Dev") || url.searchParams.get("d") || "";
  if (dev && /^[0-9a-f]{64}$/.test(dev) && !(request.headers.get("X-Init") || url.searchParams.get("x"))) {
    try {
      const raw = await env.BOT_STATE.get("dev:" + (await sha256hex(dev)));
      const o = raw ? JSON.parse(raw) : null;
      if (o && o.id) return { id: String(o.id), name: String(o.name || "").slice(0, 20), via: "dev" };
    } catch {}
    return null;
  }
  const init = request.headers.get("X-Init") || url.searchParams.get("x") || "";
  if (!init) return null;
  const p = new URLSearchParams(init); const hash = p.get("hash"); p.delete("hash");
  const dcs = [...p.entries()].map(([k, v]) => k + "=" + v).sort().join("\n");
  const secret = await hmac(new TextEncoder().encode("WebAppData"), env.BOT_TOKEN);
  const calc = [...(await hmac(secret, dcs))].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (!hash || calc !== hash) return null;
  if (Date.now() / 1000 - Number(p.get("auth_date") || 0) > 86400) return null;
  let u = {}; try { u = JSON.parse(p.get("user") || "{}"); } catch {}
  if (!u.id) return null;
  return { id: String(u.id), name: String(u.first_name || "").slice(0, 20) };
}

function appKb(rm) { return rm && rm.inline_keyboard ? rm.inline_keyboard.map((r) => r.filter((b) => b.callback_data).map((b) => ({ t: b.text, d: b.callback_data }))).filter((r) => r.length) : []; }
function appOut(cap) {
  return cap.filter((c) => /^(sendMessage|editMessageText)$/.test(c.method) || (c.body && c.body.media)).map((c) => c.body.media ? { media: true, text: c.body.caption || "", m: c.m || null } : { text: String(c.body.text || ""), kb: appKb(c.body.reply_markup) });
}
async function finishJob(env, chatId, jid, ok, items) {
  const clean = items.slice(0, 12).map((i) => ({ k: i.k === "file" ? "file" : "text", n: String(i.n || "").slice(0, 80), x: String(i.x || "").slice(0, 3500), bid: String(i.bid || "").slice(0, 40), kind: String(i.kind || ""), size: Number(i.size) || 0 }));
  const r = await doj(env, chatId, "/job/done", { jid, ok, items: clean });
  if (!r || !r.ok || !r.job) return { ok: false };
  const j = r.job; const files = clean.filter((i) => i.k === "file").map((i) => i.n);
  const txt = clean.filter((i) => i.k === "text").map((i) => i.x).join("\n\n").slice(0, 3800);
  let card = ok ? "✅ خلص " + (JOB_KIND[j.kind] || "الشغل") + "" : "❌ الشغل ده ماخلصش (ضغط على المزودين أو الملف كبير). ابعت نفس الطلب تاني وهيتعمل من الأول.";
  if (ok && txt) card = txt;
  await doj(env, chatId, "/cv/append", { id: j.cid, items: [{ r: "a", x: card, t: Date.now(), j: jid, m: clean.filter((i) => i.k === "file" && i.bid).map((i) => ({ kind: i.kind || "doc", bid: i.bid, name: i.n, size: i.size })) }] });
  try {
    const sc = (await doj(env, chatId, "/sc/get?id=" + j.cid)) || {}; const hs = sc.history || [];
    hs.push({ role: "assistant", content: (card.replace(/<[^>]+>/g, "") + (files.length ? "\n[" + files.join("] [") + "]" : "")).slice(0, 2500) });
    sc.history = hs.slice(-MAX_HISTORY); await doj(env, chatId, "/sc/put", { id: j.cid, sc });
  } catch (e) { console.log("job hist: " + e.message); }
  return { ok: true };
}
async function appApi(env, request, url) {
  const au = await appAuth(env, request, url);
  if (!au) return Response.json({ error: "auth" }, { status: 401 });
  const b = await request.json().catch(() => ({})); const chatId = au.id; const st = await getState(env, chatId);
  if (st.cur) CUR.set(String(chatId), st.cur);
  const A = b.a;
  if (A === "devlink") {
    if (au.via === "dev") return Response.json({ error: "from_telegram" });
    const tok = await mintDev(env, chatId, au.name || "");
    const AL = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const rb = crypto.getRandomValues(new Uint8Array(8));
    const code = [...rb].map((x) => AL[x % 32]).join("");
    await env.BOT_STATE.put("code:" + code, JSON.stringify({ tok }), { expirationTtl: 600 });
    return Response.json({ ok: true, url: new URL(request.url).origin + "/app#d=" + tok, code: code.slice(0, 4) + "-" + code.slice(4) });
  }
  if (A === "memlist") { const r = await doj(env, chatId, "/mem/list", { q: String(b.q || "").slice(0, 100) }); return Response.json(r || { n: 0, facts: [], hits: [] }); }
  if (A === "memdel" && b.id) { const r = await doj(env, chatId, "/mem/del", { id: String(b.id) }); return Response.json(r || { ok: false }); }
  if (A === "memwipe") { await memWipe(env, chatId, st); return Response.json({ ok: true }); }
  if (A === "devrevoke") {
    const lk = "devs:" + chatId; let list = []; try { list = JSON.parse((await env.BOT_STATE.get(lk)) || "[]"); } catch {}
    for (const h of list) await env.BOT_STATE.delete("dev:" + h);
    await env.BOT_STATE.delete(lk);
    return Response.json({ ok: true, n: list.length });
  }
  if (A === "voice") { const g = b.g === "m" ? "m" : "f"; st.voice = g; await putState(env, chatId, st); return Response.json({ ok: true, g }); }
  if (A === "home") {
    const idx = ((await doj(env, chatId, "/cv/index")) || []).filter((e) => e.n > 0);
    const cur = idx.find((e) => e.id === st.cur);
    const rem = (await chatStub(env, chatId).fetch("https://do/remind/list").then((x) => x.json()).catch(() => [])) || [];
    return Response.json({ voice: st.voice === "m" ? "m" : "f", name: isOwner(env, chatId) ? "عبدالرحمن" : (au.name.length > 1 ? au.name : ""), cur: cur && cur.title ? cur.title : "", hist: idx.length, rem: rem.length, cli: ((st.crm && st.crm.c) || []).length });
  }
  if (A === "history") {
    const idx = ((await doj(env, chatId, "/cv/index")) || []).filter((e) => e.n > 0).sort((x, y) => y.upd - x.upd).slice(0, 30);
    return Response.json({ items: idx.map((e) => ({ id: e.id, title: e.title || "", n: e.n, when: dstr(e.upd), cur: e.id === st.cur, last: e.last || "" })) });
  }
  if (A === "open" && b.id) { await openConv({ ...env, __cap: [] }, chatId, st, String(b.id)); return Response.json({ ok: true }); }
  if (A === "exportcard" && b.id) {
    const g = await doj(env, chatId, "/cv/get?id=" + String(b.id));
    if (!g || !g.meta || !g.log.length) return Response.json({ error: "empty" });
    const f = (t) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", dateStyle: "short", timeStyle: "short" }).format(new Date(t));
    const txt = `${g.meta.title || "محادثة"}\nبدأت: ${f(g.meta.ts)}\n${"=".repeat(30)}\n\n` + g.log.map((l) => `[${f(l.t)}] ${l.r === "u" ? "إنت" : "إرث"}:\n${l.x}\n`).join("\n");
    const nm = (g.meta.title || "chat").replace(/[^\w\u0600-\u06FF ]/g, "").trim().replace(/\s+/g, "_").slice(0, 30) || "chat";
    const m = await putBlob(env, chatId, new TextEncoder().encode(txt), nm + ".txt", "text/plain", "doc");
    return Response.json(m ? { m } : { error: "store" });
  }
  if (A === "export" && b.id) { await exportConv(env, chatId, String(b.id)); return Response.json({ ok: true }); }
  if (A === "del" && b.id) {
    const id = String(b.id); await doj(env, chatId, "/cv/del?id=" + id);
    if (st.cur === id) { st.cur = null; st.history = []; await putState(env, chatId, st); CUR.delete(String(chatId)); }
    return Response.json({ ok: true });
  }
  if (A === "exp") {
    const ym = cairoYMD().slice(0, 7); const mo = (st.exp || []).filter((x) => x.d.startsWith(ym)); const by = {}; let tot = 0;
    for (const x of mo) { by[x.c] = (by[x.c] || 0) + x.a; tot += x.a; }
    return Response.json({ n: mo.length, total: Math.round(tot), cats: Object.entries(by).sort((x, y) => y[1] - x[1]).map(([c, v]) => [c, Math.round(v)]), recent: mo.slice(-8).reverse().map((x) => ({ d: x.d, a: Math.round(x.a), c: x.c, n: x.n || "" })) });
  }
  if (A === "deals") {
    const d = ((st.crm && st.crm.d) || []).slice().reverse(); const ex = d.filter((x) => x.st !== "lost").reduce((s, x) => s + (x.comm || 0), 0); const won = d.filter((x) => x.st === "won").reduce((s, x) => s + (x.comm || 0), 0);
    return Response.json({ items: d.slice(0, 30), exp: Math.round(ex), won: Math.round(won) });
  }
  if (A === "deal" && b.id && (b.s === "won" || b.s === "lost")) {
    const x = ((st.crm && st.crm.d) || []).find((y) => y.id === b.id); if (x) { x.st = b.s; await putState(env, chatId, st); }
    return Response.json({ ok: true });
  }
  if (A === "clients") return Response.json({ items: ((st.crm && st.crm.c) || []).slice().reverse().slice(0, 50).map((x) => ({ n: x.n, ph: x.ph, need: x.need, lu: x.lu || x.t || 0, fu: x.fu || 0, s: x.s || "new" })) });
  if (A === "rem") {
    const l = (await chatStub(env, chatId).fetch("https://do/remind/list").then((x) => x.json()).catch(() => [])) || [];
    return Response.json({ items: l.sort((x, y) => x.at - y.at).map((r) => ({ text: r.text, at: r.at, when: whenText(r.at) })) });
  }
  if (A === "cur") {
    const g = st.cur ? await doj(env, chatId, "/cv/get?id=" + st.cur) : null;
    return Response.json({ title: (g && g.meta && g.meta.title) || "", log: ((g && g.log) || []).slice(-60).map((l) => ({ r: l.r, x: l.x })) });
  }
  if (A === "conv" && b.id) {
    const g = await doj(env, chatId, "/cv/get?id=" + String(b.id));
    if (!g || !g.meta) return Response.json({ error: "nocid" }, { status: 404 });
    return Response.json({ title: (g.meta && g.meta.title) || "", log: (g.log || []).slice(-60).map((l) => ({ r: l.r, x: l.x, j: l.j, m: l.m })) });
  }
  if (A === "newconv") {
    const id = newConvId(); await doj(env, chatId, "/cv/new", { id }); await doj(env, chatId, "/sc/put", { id, sc: {} });
    return Response.json({ id, title: "" });
  }
  if (A === "jobs") {
    const l = (await doj(env, chatId, "/job/list")) || [];
    for (const j of l) if (j.st === "run" && j.t0 && Date.now() - j.t0 > 12 * 60e3) { j.st = "done"; await doj(env, chatId, "/job/done", { jid: j.jid, ok: false }); }
    return Response.json({ items: l.map((j) => ({ jid: j.jid, cid: j.cid, kind: j.kind, st: j.st })) });
  }
  if (A === "attach") {
    const cid = String(b.cid || ""); const bid = String(b.bid || "");
    const meta = cid ? await doj(env, chatId, "/cv/get?id=" + cid) : null;
    if (!meta || !meta.meta || !/^b[\w]{5,40}$/.test(bid)) return Response.json({ error: "bad" }, { status: 400 });
    const nm = String(b.name || "file").slice(0, 80), mime = String(b.mime || ""), cap0 = String(b.caption || "").slice(0, 500).trim(); const size = Number(b.size) || 0;
    const cap = []; const e2 = { ...env, __cap: cap, __app: true, __cid: cid, __uid: String(chatId), __capPass: /^send(Document|Photo|Audio|Voice|Video|MediaGroup|Animation)$/ };
    const fid = "app:" + bid; const isImg = /^image\//.test(mime);
    const msg = isImg ? { chat: { id: Number(chatId) }, from: { id: Number(chatId) }, photo: [{ file_id: fid }], caption: cap0 } : { chat: { id: Number(chatId) }, from: { id: Number(chatId) }, document: { file_id: fid, file_name: nm, file_size: size }, caption: cap0 };
    await doj(env, chatId, "/cv/append", { id: cid, items: [{ r: "u", x: "📎 " + nm + (cap0 ? " · " + cap0 : ""), t: Date.now() }] });
    await localLock(chatId + ":" + cid, async () => { await handleMessage(e2, msg); });
    return Response.json({ out: appOut(cap) });
  }
  if (A === "chat" || A === "cb") {
    const cid = String(b.cid || "");
    const meta = cid ? await doj(env, chatId, "/cv/get?id=" + cid) : null;
    if (!meta || !meta.meta) return Response.json({ error: "nocid" }, { status: 400 });
    if (A === "chat" && /^\/new\b/i.test(String(b.text || "").trim())) return Response.json({ out: [] });
    if (A === "cb" && b.d === "m:new") return Response.json({ out: [], newchat: true });
    if (A === "cb" && /^m:ho:/.test(String(b.d))) return Response.json({ out: [], open: String(b.d).slice(5) });
    const cap = []; const e2 = { ...env, __cap: cap, __app: true, __cid: cid, __uid: String(chatId), __capPass: /^send(Document|Photo|Audio|Voice|Video|MediaGroup|Animation)$/ };
    const run = async () => {
      if (A === "chat" && typeof b.text === "string" && b.text.trim()) await handleMessage(e2, { chat: { id: Number(chatId) }, text: b.text.slice(0, 4000), from: { id: Number(chatId) } });
      else if (A === "cb" && typeof b.d === "string" && b.d.startsWith("m:")) await handleCallback(e2, { id: "app", data: b.d, message: { chat: { id: Number(chatId) } }, from: { id: Number(chatId) } });
    };
    await localLock(chatId + ":" + cid, run);
    if (A === "chat" && String(b.text || "").trim()) {
      try {
        const ut = String(b.text).trim().slice(0, 1500); const sc2 = (await doj(env, chatId, "/sc/get?id=" + cid)) || {}; const hs = sc2.history || [];
        const seen = hs.slice(-4).some((h) => h && h.role === "user" && String(h.content).slice(0, 1500) === ut);
        if (!seen) {
          const at = cap.filter((c) => /^(sendMessage|editMessageText)$/.test(c.method)).map((c) => String(c.body.text || "").replace(/<[^>]+>/g, "")).filter(Boolean).join("\n").slice(0, 2500);
          const mm = cap.filter((c) => c.m && c.body && c.body.media).map((c) => "[" + (c.m.name || c.m.kind) + "]").join(" ");
          const ans = (at + (mm ? "\n" + mm : "")).trim();
          if (ans) { hs.push({ role: "user", content: ut }, { role: "assistant", content: ans }); sc2.history = hs.slice(-MAX_HISTORY); await doj(env, chatId, "/sc/put", { id: cid, sc: sc2 }); }
        }
      } catch (e) { console.log("hist: " + e.message); }
    }
    if (A === "chat" && String(b.text || "").trim().startsWith("/")) { const t0 = Date.now(); await doj(env, chatId, "/cv/append", { id: cid, items: [{ r: "u", x: String(b.text).slice(0, 2000), t: t0 }, ...cap.filter((c) => /^(sendMessage|editMessageText)$/.test(c.method) && c.body && c.body.text).map((c) => ({ r: "a", x: String(c.body.text).slice(0, 2000), t: t0 }))] }); }
    try {
      const ms = cap.filter((c) => c.m && c.body && c.body.media);
      if (ms.length) await doj(env, chatId, "/cv/append", { id: cid, items: [{ r: "a", x: ms.map((c) => c.body.caption || "").filter(Boolean).join(" · ").slice(0, 300), t: Date.now(), m: ms.map((c) => ({ kind: c.m.kind, bid: c.m.bid, fid: c.m.fid, name: c.m.name || "", size: c.m.size || 0 })) }] });
      const txt = String(b.text || "").trim();
      if (A === "chat" && txt) {
        const g2 = await doj(env, chatId, "/cv/get?id=" + cid); const cur = g2 && g2.meta && g2.meta.title || "";
        const LAB = { "/poem": "شعر ونشيد", "/imagine": "صورة من وصف", "/search": "بحث", "/agent": "مهمة ذكية", "/pdf": "ملف PDF", "/excel": "إكسل", "/word": "وورد", "/site": "موقع", "/video": "فيديو", "/code": "كود", "/edit": "تعديل صورة", "/montage": "فيديو", "/xlsx": "إكسل", "/docx": "وورد", "/history": "", "/mode": "" };
        const first = txt.split(/\s+/)[0].toLowerCase(); const arg = txt.slice(first.length).trim();
        let nt = "";
        if (txt.startsWith("/")) { const lab = LAB[first]; if (lab && !cur) nt = (lab + (arg ? " · " + arg.slice(0, 18) : "")).slice(0, 32); }
        else if (!cur) nt = txt.replace(/\s+/g, " ").slice(0, 28);
        else if (Object.values(LAB).includes(cur)) nt = (cur + " · " + txt.replace(/\s+/g, " ").slice(0, 18)).slice(0, 32);
        if (nt) await doj(env, chatId, "/cv/title", { id: cid, title: nt });
      }
    } catch (e) { console.log("app log: " + e.message); }
    return Response.json({ out: appOut(cap) });
  }
  if (A === "remdel" && b.at && typeof b.text === "string") { await chatStub(env, chatId).fetch("https://do/remind/del", { method: "POST", body: JSON.stringify({ at: Number(b.at), text: b.text }) }); return Response.json({ ok: true }); }
  if (A === "go") {
    const cmd = String(b.cmd || ""); if (!APP_CMDS.has(cmd)) return Response.json({ error: "cmd" }, { status: 400 });
    if (cmd) await handleMessage(env, { chat: { id: Number(chatId) }, text: cmd, from: { id: Number(chatId) } });
    return Response.json({ ok: true });
  }
  return Response.json({ error: "a" }, { status: 400 });
}

const ICON192 = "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";
const ICON512 = "iVBORw0KGgoAAAANSUhEUgAAAgAAAAIACAIAAAB7GkOtAAAQAElEQVR4nOydW+xu21nWn1HaXbq3TSmUQxGi0ChgsIhISDwQD4mJiUETE2KMJBov9EKNN8SESDTqlRFBEzCGRC88QLxAjUFNjBgvIBJMIEIJhy205dSGbtq9u+neuy1ruNb/m2OM5x1jzP9/7d7smby/H+nqt771jcOcs4z3eZ9xmG9+9rl3CAAA8vEmAQBASggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJIQAAACSFAAAAkBQCAABAUggAAABJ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hQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAkhQAAAJAUAgAAQFIIAAAASSEAAAAk5f8DAAD//18NcVoAAAAGSURBVAMAPTS8gtyHBeYAAAAASUVORK5CYII=";
const ICON180 = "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";
const SW_JS = `const C = "erth-shell-v1";
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(C).then((c) => c.add("/app")).catch(() => {})); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== C).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const r = e.request; const u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin) return;
  if (u.pathname === "/app" || r.mode === "navigate") {
    e.respondWith(fetch(r).then((res) => { if (res.ok && u.pathname === "/app") { const cp = res.clone(); caches.open(C).then((c) => c.put("/app", cp)); } return res; }).catch(() => caches.match("/app")));
  }
});`;
// APP_HTML_BEGIN
const APP_HTML = "<!doctype html>\n<html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no\">\n<title>إرث</title>\n<link rel=\"manifest\" href=\"/manifest.webmanifest\"><link rel=\"apple-touch-icon\" href=\"/apple-touch-icon.png\"><meta name=\"theme-color\" content=\"#0a0b0f\"><meta name=\"mobile-web-app-capable\" content=\"yes\"><meta name=\"apple-mobile-web-app-capable\" content=\"yes\"><meta name=\"apple-mobile-web-app-title\" content=\"إرث\"><meta name=\"apple-mobile-web-app-status-bar-style\" content=\"black-translucent\">\n<script src=\"https://telegram.org/js/telegram-web-app.js\"></script>\n<link href=\"https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;800&display=swap\" rel=\"stylesheet\">\n<style>\n:root{--bg:#0a0b0f;--card:#14161d;--card2:#1b1e28;--line:#262a37;--gold:#d9b45a;--gold2:#f3dc9b;--tx:#f2efe6;--mut:#8d909c;--ok:#4fd18b;--bad:#ef6b6b}\n*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}\nhtml,body{margin:0;background:var(--bg);color:var(--tx);font-family:Cairo,system-ui,-apple-system,\"Segoe UI\",Tahoma,sans-serif;overscroll-behavior:none}\nbody{min-height:100vh;padding-bottom:92px;background:radial-gradient(900px 420px at 80% -10%,rgba(217,180,90,.16),transparent 60%),radial-gradient(700px 400px at -10% 10%,rgba(90,120,217,.10),transparent 60%),var(--bg)}\n:root{--sat:0px;--sab:0px}\n.top{padding:calc(22px + var(--sat)) 20px 6px;display:flex;align-items:center;gap:14px}\n.logo{width:54px;height:54px;border-radius:18px;background:linear-gradient(145deg,#2a2412,#0f0f12);border:1px solid rgba(217,180,90,.5);display:grid;place-items:center;font-size:30px;font-weight:800;color:var(--gold);box-shadow:0 8px 30px rgba(217,180,90,.18)}\n.hi h1{margin:0;font-size:22px;font-weight:800;letter-spacing:.2px}\n.hi p{margin:2px 0 0;color:var(--mut);font-size:13px}\n.page{display:none;padding:10px 16px 0;animation:in .28s ease}\n.page.on{display:block}\n@keyframes in{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}\n.hero{margin-top:12px;border-radius:24px;padding:18px;background:linear-gradient(135deg,rgba(217,180,90,.22),rgba(217,180,90,.05) 55%,rgba(20,22,29,.9));border:1px solid rgba(217,180,90,.35);position:relative;overflow:hidden}\n.hero small{color:var(--gold2);opacity:.85;font-size:12px}\n.hero b{display:block;font-size:17px;margin:6px 0 14px;line-height:1.5}\n.btn{display:inline-flex;align-items:center;gap:8px;border:0;border-radius:14px;padding:11px 18px;font:600 14px Cairo,system-ui;color:#201a08;background:linear-gradient(135deg,var(--gold2),var(--gold));box-shadow:0 6px 20px rgba(217,180,90,.25);cursor:pointer}\n.btn.ghost{background:var(--card2);color:var(--tx);box-shadow:none;border:1px solid var(--line)}\n.sec{margin:22px 4px 10px;font-size:14px;color:var(--gold2);font-weight:600;letter-spacing:.3px}\n.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}\n.tile{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:14px;min-height:92px;display:flex;flex-direction:column;justify-content:space-between;transition:.15s transform,.15s border-color;cursor:pointer}\n.tile:active{transform:scale(.96);border-color:var(--gold)}\n.tile i{font-style:normal;font-size:26px}\n.tile b{font-size:15px;font-weight:600}\n.tile span{font-size:11.5px;color:var(--mut);line-height:1.4}\n.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:12px}\n.stat{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:10px 8px;text-align:center}\n.stat b{display:block;font-size:19px;color:var(--gold2)}\n.stat span{font-size:11px;color:var(--mut)}\n.row{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:13px 14px;margin-bottom:9px;display:flex;align-items:center;gap:10px}\n.row .m{flex:1;min-width:0}\n.row .m b{display:block;font-size:14.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.row .m span{font-size:12px;color:var(--mut)}\n.ico{width:38px;height:38px;border-radius:12px;background:var(--card2);display:grid;place-items:center;font-size:18px;flex:none}\n.sm{border:0;background:var(--card2);color:var(--tx);border-radius:11px;width:36px;height:36px;font-size:16px;cursor:pointer;border:1px solid var(--line)}\n.sm.bad{color:var(--mut)}.sm.bad:active{color:var(--bad)}\n.empty{text-align:center;color:var(--mut);padding:50px 20px;font-size:14px;line-height:1.8}\n.empty i{display:block;font-style:normal;font-size:40px;margin-bottom:6px;opacity:.8}\n.tot{border-radius:22px;padding:18px;background:var(--card);border:1px solid var(--line);margin-bottom:12px}\n.tot b{font-size:30px;color:var(--gold2);display:block}\n.tot span{color:var(--mut);font-size:12.5px}\n.bar{height:8px;border-radius:6px;background:var(--card2);margin-top:6px;overflow:hidden}\n.bar div{height:100%;background:linear-gradient(90deg,var(--gold),var(--gold2));border-radius:6px}\n.tabs{position:fixed;bottom:0;left:0;right:0;padding:10px 14px calc(10px + max(env(safe-area-inset-bottom),var(--sab)));background:rgba(10,11,15,.88);backdrop-filter:blur(16px);border-top:1px solid var(--line);display:flex;gap:6px;z-index:9}\n.tab{flex:1;text-align:center;padding:8px 0;border-radius:14px;color:var(--mut);font-size:11.5px;cursor:pointer;transition:.2s}\n.tab i{display:block;font-style:normal;font-size:20px;margin-bottom:1px}\n.tab.on{color:var(--gold2);background:rgba(217,180,90,.12)}\n.pill{display:inline-block;padding:2px 9px;border-radius:99px;font-size:11px;background:var(--card2);color:var(--mut)}\n.pill.ok{color:var(--ok)}.pill.bad{color:var(--bad)}\n.skel{height:64px;border-radius:18px;margin-bottom:9px;background:linear-gradient(90deg,var(--card),var(--card2),var(--card));background-size:200% 100%;animation:sk 1.2s infinite}\n@keyframes sk{to{background-position:-200% 0}}\n\nbody.chatmode{padding-bottom:0;overflow:hidden}\n#p-chat{padding:0;display:none;flex-direction:column}\n#p-chat.on{display:flex;position:fixed;top:calc(84px + var(--sat));left:0;right:0;bottom:calc(102px + max(env(safe-area-inset-bottom),var(--sab)))}\n#msgs{flex:1;position:relative;min-height:0}\n.mc{position:absolute;inset:0;overflow-y:auto;padding:12px 14px 6px;display:none;flex-direction:column;gap:9px}\n.mc.on{display:flex}\n.strip{display:flex;gap:7px;overflow-x:auto;padding:2px 12px 6px;flex:none}\n.ct{flex:none;max-width:150px;display:flex;align-items:center;gap:7px;border:1px solid var(--line);background:var(--card);color:var(--mut);border-radius:99px;padding:7px 13px;font:600 12px Cairo,system-ui;cursor:pointer}\n.ct span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.ct.on{color:var(--gold2);border-color:rgba(217,180,90,.55);background:rgba(217,180,90,.1)}\n.dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--ok)}\n.dot.run{background:var(--gold);animation:bl 1s infinite}\n.runb{font-size:11px;color:var(--gold2);border:1px solid rgba(217,180,90,.4);border-radius:99px;padding:2px 9px}\n.b{max-width:86%;padding:11px 14px;border-radius:20px;font-size:14.5px;line-height:1.75;white-space:pre-wrap;word-wrap:break-word;animation:in .22s ease}\n.b.u{align-self:flex-start;background:linear-gradient(135deg,var(--gold2),var(--gold));color:#1d1707;border-bottom-right-radius:6px;font-weight:600}\n.b.a{align-self:flex-end;background:var(--card);border:1px solid var(--line);border-bottom-left-radius:6px}\n.b.f{align-self:center;background:transparent;border:1px dashed var(--line);color:var(--mut);font-size:12.5px}\n.chips{display:flex;flex-wrap:wrap;gap:7px;align-self:flex-end;max-width:92%}\n.chip{border:1px solid rgba(217,180,90,.4);color:var(--gold2);background:rgba(217,180,90,.08);border-radius:99px;padding:7px 14px;font:600 12.5px Cairo,system-ui;cursor:pointer}\n.chip:active{background:rgba(217,180,90,.25)}\n.typing{align-self:flex-end;display:flex;gap:5px;padding:14px 16px;background:var(--card);border:1px solid var(--line);border-radius:20px}\n.typing i{width:7px;height:7px;border-radius:50%;background:var(--gold);animation:bl 1.1s infinite}\n.typing i:nth-child(2){animation-delay:.18s}.typing i:nth-child(3){animation-delay:.36s}\n@keyframes bl{0%,80%,100%{opacity:.25;transform:scale(.8)}40%{opacity:1;transform:scale(1.1)}}\n.comp{display:flex;gap:8px;align-items:flex-end;padding:8px 12px 12px;background:rgba(10,11,15,.9)}\n.comp textarea{flex:1;resize:none;max-height:120px;min-height:46px;border-radius:22px;border:1px solid var(--line);background:var(--card);color:var(--tx);padding:12px 16px;font:400 15px Cairo,system-ui;outline:none;direction:rtl}\n.comp textarea:focus{border-color:var(--gold)}\n.send{width:46px;height:46px;border-radius:50%;border:0;background:linear-gradient(135deg,var(--gold2),var(--gold));color:#201a08;font-size:19px;cursor:pointer;flex:none}\n.cbar{display:flex;gap:8px;align-items:center;padding:8px 14px}\n.cbar b{font-size:14px;color:var(--gold2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.cbar .sm{width:38px;padding:0}.cbar .ttl{flex:1;min-width:0;display:flex;align-items:center;gap:6px;background:none;border:0;color:var(--gold2);padding:6px 4px;text-align:right;font-family:Cairo,system-ui;justify-content:flex-start}.cbar .ttl b{font-size:14.5px;font-weight:600;color:var(--tx,#e8e6df);flex:0 1 auto}.cbar .ttl .ic{flex:none;color:var(--mut)}.cbar .ttl .runb{flex:none}\n\n.ic{display:block}\n.tile i,.tab i{font-style:normal;display:block}\n.tile i{color:var(--gold);margin-bottom:10px}\n.tab i{margin:0 auto 3px;width:22px;height:22px}\n.sm{display:grid;place-items:center}\n.cbar .sm{display:inline-flex;gap:4px;align-items:center}\n.logo{font-family:Cairo,system-ui}\n.seg{display:flex;gap:6px;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:5px;margin:8px 0 14px;position:sticky;top:0;z-index:5;backdrop-filter:blur(10px)}\n.seg button{flex:1;border:0;background:transparent;color:var(--mut);font:600 12px Cairo,system-ui;border-radius:13px;padding:9px 2px;display:flex;flex-direction:column;align-items:center;gap:3px;cursor:pointer;transition:.2s}\n.seg button.on{background:linear-gradient(135deg,rgba(243,220,155,.18),rgba(217,180,90,.1));color:var(--gold2);box-shadow:inset 0 0 0 1px rgba(217,180,90,.35)}\n.w{display:none;animation:in .25s ease}.w.on{display:block}\n.sum{border-radius:24px;padding:20px;margin-bottom:14px;background:linear-gradient(140deg,rgba(217,180,90,.2),rgba(20,22,29,.95) 60%);border:1px solid rgba(217,180,90,.3);display:flex;align-items:center;gap:16px}\n.sum .t b{font-size:30px;line-height:1.1;display:block;color:var(--gold2)}\n.sum .t span{font-size:12.5px;color:var(--mut)}\n.donut{flex:none}\n.legend{display:flex;flex-direction:column;gap:7px;margin-bottom:14px}\n.lg{display:flex;align-items:center;gap:10px;background:var(--card);border:1px solid var(--line);border-radius:15px;padding:10px 12px;font-size:13.5px}\n.lg i{width:10px;height:10px;border-radius:50%;flex:none}\n.lg b{margin-inline-start:auto;font-weight:600}\n.lg em{font-style:normal;color:var(--mut);font-size:12px}\n.addb{width:100%;margin-top:6px;justify-content:center}\n.fil{display:flex;gap:7px;margin-bottom:12px}\n.fil button{border:1px solid var(--line);background:var(--card);color:var(--mut);border-radius:99px;padding:7px 14px;font:600 12px Cairo,system-ui;cursor:pointer}\n.fil button.on{color:var(--gold2);border-color:rgba(217,180,90,.5);background:rgba(217,180,90,.1)}\n.dc{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:14px;margin-bottom:10px}\n.dc .h{display:flex;justify-content:space-between;align-items:flex-start;gap:8px}\n.dc .h b{font-size:15px}\n.dc .h span{font-size:12px;color:var(--mut)}\n.dc .n{display:flex;gap:18px;margin:12px 0 4px}\n.dc .n div{font-size:11.5px;color:var(--mut)}.dc .n b{display:block;font-size:16px;color:var(--tx)}\n.dc .n .g b{color:var(--gold2)}\n.acts{display:flex;gap:8px;margin-top:10px}\n.acts .btn{flex:1;justify-content:center;padding:9px}\n.pill{padding:3px 11px}\n.av{width:42px;height:42px;border-radius:50%;background:linear-gradient(135deg,#2a2412,#15161c);border:1px solid rgba(217,180,90,.45);display:grid;place-items:center;color:var(--gold2);font-weight:800;flex:none}\na.sm{text-decoration:none;color:var(--ok)}\n.rm .ico{color:var(--gold)}\n\n.b{unicode-bidi:plaintext}\n.top{padding:calc(8px + var(--sat)) 20px 6px}\nbody.chatmode .top{display:none}\n#p-chat.on{top:var(--sat);bottom:calc(92px + max(env(safe-area-inset-bottom),var(--sab)))}\n.cbar{padding:6px 12px}\n.cbar .sm.i{width:38px;padding:0}\n.mm{align-self:flex-end;max-width:90%;display:flex;flex-direction:column;gap:6px;animation:in .25s ease}\n.pic{border-radius:20px;overflow:hidden;border:1px solid var(--line);background:var(--card);cursor:pointer}\n.pic img{display:block;width:100%;min-width:230px;max-height:360px;object-fit:cover;background:var(--card2);min-height:160px}\n.pic .bar2{display:flex;justify-content:space-between;align-items:center;padding:7px 12px;font-size:12px;color:var(--mut)}\n.pic video,.mm video{display:block;width:100%;border-radius:20px;background:#000;max-height:360px}\n.mm audio{width:250px}\n.fc{display:flex;gap:12px;align-items:center;background:linear-gradient(135deg,var(--card),var(--card2));border:1px solid var(--line);border-radius:20px;padding:12px;min-width:260px}\n.fi{width:46px;height:56px;border-radius:13px;display:grid;place-items:center;font:800 11px Cairo,system-ui;color:#fff;flex:none;box-shadow:0 6px 16px rgba(0,0,0,.35)}\n.fc .fm{flex:1;min-width:0}\n.fc .fm b{display:block;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;unicode-bidi:plaintext;text-align:start}\n.fc .fm span{font-size:11.5px;color:var(--mut)}\n.fc .ab{display:flex;gap:6px;margin-top:8px}\n.fc .ab button{border:1px solid rgba(217,180,90,.45);background:rgba(217,180,90,.1);color:var(--gold2);border-radius:10px;padding:5px 12px;font:600 12px Cairo,system-ui;cursor:pointer}\n.fc .ab button.pr{background:linear-gradient(135deg,var(--gold2),var(--gold));color:#201a08;border:0}\n.cap2{font-size:12px;color:var(--mut);padding:0 4px}\n.viewer{position:fixed;inset:0;background:rgba(0,0,0,.94);z-index:60;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:20px}\n.viewer img{max-width:100%;max-height:72%;border-radius:14px}\n.code{position:relative;direction:ltr;margin:6px 0;background:#0b0c11;border:1px solid var(--line);border-radius:14px}\n.code pre{margin:0;padding:12px;overflow-x:auto;font:12.5px/1.6 ui-monospace,Menlo,monospace;color:#d8e0f0;white-space:pre;text-align:left}\n.code .cp{position:absolute;top:6px;right:6px;border:0;border-radius:8px;background:var(--card2);color:var(--gold2);font:600 11px Cairo,system-ui;padding:3px 9px;cursor:pointer}\n.b code{background:rgba(255,255,255,.08);border-radius:6px;padding:1px 5px;font-size:13px;direction:ltr;unicode-bidi:isolate}\n.b a{color:var(--gold2);word-break:break-all}\n.sheetbg{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:40;display:flex;align-items:flex-end}\n.sheet{width:100%;max-height:78%;overflow-y:auto;background:var(--card);border-radius:26px 26px 0 0;border:1px solid var(--line);padding:14px 14px calc(18px + var(--sab));animation:up .25s ease}\n@keyframes up{from{transform:translateY(40px);opacity:0}to{transform:none;opacity:1}}\n.sheet h3{margin:4px 6px 12px;font-size:15px;color:var(--gold2)}\n.sr{display:flex;align-items:center;gap:11px;padding:11px 10px;border-radius:16px;margin-bottom:6px;background:var(--card2);border:1px solid transparent}\n.sr.on{border-color:rgba(217,180,90,.5)}\n.sr .m{flex:1;min-width:0}\n.sr .m b{display:block;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.sr .m span{display:block;font-size:12px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.sr .st{font-size:11px;color:var(--mut);flex:none}\n.sr .x{border:0;background:transparent;color:var(--mut);padding:4px;cursor:pointer}\n.nameb{display:none}\n\n/* calm compact pass */\nbody{font-size:13.5px}\n.hi h1{font-size:18px;font-weight:700}.hi p{font-size:12px}\n.logo{width:42px;height:42px;border-radius:14px;font-size:23px}\n.top{gap:11px}\n.hero{padding:14px;border-radius:20px}.hero b{font-size:15px;margin:4px 0 11px}\n.btn{padding:8px 14px;font-size:12.5px;border-radius:12px;gap:6px;box-shadow:none}\n.sec{font-size:12.5px;margin:18px 4px 8px;font-weight:600}\n.tbw{overflow-x:auto;margin:6px 0}.tb{border-collapse:collapse;font-size:12.5px;width:100%}.tb th,.tb td{border:1px solid var(--line);padding:5px 8px;text-align:right}.tb th{color:var(--gold);font-weight:600}\n.tile{padding:11px 12px;min-height:76px;border-radius:16px}.tile b{font-size:13.5px;font-weight:600}.tile span{font-size:11px}\n.tile i svg{width:19px;height:19px}.tile i{margin-bottom:6px}\n.stat b{font-size:16px;min-height:22px}.stat span{font-size:10.5px}.stat{padding:8px 6px;border-radius:14px}\n.row{padding:10px 12px;border-radius:15px;margin-bottom:7px}.row .m b{font-size:13.5px}.row .m span{font-size:11.5px}\n.ico{width:32px;height:32px;border-radius:10px}.ico svg{width:16px;height:16px}\n.sm{width:32px;height:32px;border-radius:10px}.sm svg{width:15px;height:15px}\n.tot b{font-size:24px}.tot{padding:14px;border-radius:18px}\n.tabs{padding:6px 12px calc(6px + max(env(safe-area-inset-bottom),var(--sab)))}\n.tab{padding:5px 0;font-size:10.5px}.tab i{width:19px;height:19px;margin-bottom:1px}.tab i svg{width:19px;height:19px}\n.sum{padding:15px;border-radius:20px}.sum .t b{font-size:24px}\n.lg{padding:8px 11px;font-size:12.5px;border-radius:13px}\n.dc{padding:12px;border-radius:17px}.dc .h b{font-size:14px}.dc .n b{font-size:14px}\n.seg{padding:4px;border-radius:15px}.seg button{font-size:11px;padding:7px 2px}.seg button svg{width:16px;height:16px}\n.fil button{font-size:11.5px;padding:5px 12px}\n.b{font-size:13.5px;line-height:1.7;padding:8px 12px;border-radius:16px;max-width:84%;font-weight:400}\n.b.u{font-weight:500}\n.b.f{font-size:11.5px}\n.mc{gap:7px;padding:10px 12px 4px}\n.chip{font-size:11.5px;padding:5px 11px}\n.comp{padding:6px 10px 10px;gap:7px}\n.comp textarea{min-height:40px;font-size:14px;padding:9px 14px;border-radius:20px}\n.send{width:40px;height:40px;font-size:16px}.send svg{width:18px;height:18px}\n.cbar{padding:5px 10px}.cbar b{font-size:12.5px;font-weight:600}\n.cbar .sm.i{width:32px}.cbar .sm{font-size:11.5px;height:32px}\n#p-chat.on{bottom:calc(80px + max(env(safe-area-inset-bottom),var(--sab)))}\n.pic{border-radius:16px}.pic img{min-width:200px;max-height:300px;min-height:120px}.pic .bar2{padding:5px 10px;font-size:11px}\n.mm{max-width:84%;gap:5px}.mm audio{width:220px;height:36px}\n.fc{gap:9px;padding:8px 10px;border-radius:15px;min-width:0;width:240px}\n.fi{width:34px;height:40px;border-radius:10px;font-size:9.5px;box-shadow:none}\n.fc .fm b{font-size:12.5px;font-weight:600}.fc .fm span{font-size:10.5px}\n.fc .ab{margin-top:5px;gap:5px}.fc .ab button{padding:3px 10px;font-size:11px;border-radius:9px}\n.cap2{font-size:11px}\n.code pre{font-size:11.5px;padding:9px}.b code{font-size:12px}\n.ct{font-size:11px;padding:5px 11px}\n.call .av2{width:104px;height:104px;font-size:44px;margin-top:30px}.call h2{font-size:18px}.call .rb{width:56px;height:56px}\n\n.toast{position:fixed;left:50%;bottom:calc(96px + var(--sab));transform:translate(-50%,20px);background:var(--card2);border:1px solid var(--line);color:var(--tx);padding:8px 16px;border-radius:99px;font-size:12.5px;opacity:0;pointer-events:none;transition:.25s;z-index:99}.toast.on{opacity:1;transform:translate(-50%,0)}\n.neterr{text-align:center;color:var(--mut);padding:36px 20px;font-size:13px;line-height:1.9}.neterr .btn{margin-top:10px}\n.sm{position:relative}.sm::after{content:'';position:absolute;inset:-6px}\n.welc{margin-top:12px;border-radius:20px;padding:14px;background:var(--card);border:1px solid rgba(217,180,90,.3)}.welc b{display:block;font-size:14.5px;margin-bottom:3px}.welc p{margin:0 0 10px;color:var(--mut);font-size:12px;line-height:1.7}.welc .chips{align-self:auto;max-width:100%}.welc .x{float:left;border:0;background:none;color:var(--mut);font-size:18px;cursor:pointer;padding:0 4px}\n.tab{font-size:11px!important}.stat span{font-size:11px!important}.fc .fm span{font-size:11px!important}.chip{min-height:32px}.ct{min-height:32px}\n.spk{display:inline-flex;vertical-align:middle;margin-inline-start:8px;opacity:.55;cursor:pointer;padding:6px;margin:-6px -6px -6px 2px}.spk:active{opacity:1}\n.send.mic{background:var(--card2);color:var(--gold2);border:1px solid var(--line)}.send.mic.rec{background:#e5484d;color:#fff;border:0;animation:bl 1.2s infinite}\n.b.u svg{display:inline-block;vertical-align:-2px}\n.call{position:fixed;inset:0;z-index:80;background:radial-gradient(700px 500px at 50% 20%,rgba(217,180,90,.22),transparent 60%),#07080b;display:flex;flex-direction:column;align-items:center;padding:calc(30px + var(--sat)) 22px calc(30px + var(--sab));animation:in .3s ease}\n.call .av2{width:132px;height:132px;border-radius:50%;margin-top:40px;display:grid;place-items:center;font:800 56px Cairo,system-ui;color:var(--gold);background:linear-gradient(145deg,#2a2412,#0f0f12);border:1px solid rgba(217,180,90,.55);box-shadow:0 0 0 calc(8px + var(--lv,0)*34px) rgba(217,180,90,.12),0 0 0 calc(18px + var(--lv,0)*60px) rgba(217,180,90,.06);transition:box-shadow .08s}\n.call h2{margin:22px 0 4px;font-size:22px}\n.call .stt{color:var(--gold2);font-size:14px;min-height:22px}\n.call .tm{color:var(--mut);font-size:13px;margin-top:4px;font-variant-numeric:tabular-nums}\n.call canvas{margin-top:26px;width:100%;max-width:340px;height:64px}\n.call .cp2{flex:1;width:100%;max-width:360px;margin-top:14px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;justify-content:flex-end;text-align:center}\n.call .cp2 div{font-size:14px;line-height:1.7;color:var(--mut);unicode-bidi:plaintext}\n.call .cp2 div.a{color:var(--tx);font-size:15.5px}\n.call .btns{display:flex;gap:26px;margin-top:16px}\n.call .rb{width:66px;height:66px;border-radius:50%;border:1px solid var(--line);background:var(--card2);color:var(--tx);display:grid;place-items:center;cursor:pointer}\n.call .rb.on{background:#fff;color:#111}\n.call .rb.end{background:#e5484d;border:0;color:#fff}\n.vsel{display:flex;gap:4px;background:var(--card);border:1px solid var(--line);border-radius:99px;padding:3px;margin-top:6px}.vsel button{border:0;background:transparent;color:var(--mut);font:600 12px Cairo,system-ui;border-radius:99px;padding:5px 18px;cursor:pointer}.vsel button.on{background:rgba(217,180,90,.18);color:var(--gold2)}\n.call .lat{font-size:11px;color:var(--mut);margin-top:8px;min-height:14px}\n\n/* ===== V2 design system: calm, light, compact ===== */\n:root{--bg:#0e0f13;--card:#16181e;--card2:#1c1f26;--line:rgba(255,255,255,.07);--gold:#cfae63;--gold2:#e6cf94;--tx:#ecebe6;--mut:#8b8e99;--ok:#58c58f;--bad:#e5726f;--r1:10px;--r2:14px;--r3:18px}\nbody{background:var(--bg);padding-bottom:calc(64px + max(env(safe-area-inset-bottom),var(--sab)));font-size:14px}\nbody::before{content:\"\";position:fixed;inset:0;pointer-events:none;background:radial-gradient(520px 260px at 85% -8%,rgba(207,174,99,.07),transparent 70%)}\n.page{padding:6px 16px 0}\n@keyframes in{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}\n/* home */\n.top{padding:calc(14px + var(--sat)) 20px 2px;gap:12px}\n.logo{width:38px;height:38px;border-radius:12px;font-size:17px;background:var(--card);border:1px solid var(--line);color:var(--gold2);box-shadow:none}\n.hi h1{font-size:17px;font-weight:700;letter-spacing:0}\n.hi p{font-size:12px;margin:1px 0 0}\n.hero{margin-top:14px;border-radius:var(--r2);padding:12px 14px;background:var(--card);border:1px solid var(--line);box-shadow:none;display:flex;align-items:center;gap:12px}\n.hero small{display:block;font-size:11px;color:var(--mut);opacity:1}\n.hero b{font-size:13.5px;font-weight:600;margin:1px 0 0;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.hero>div{flex:1;min-width:0}\n.btn{border-radius:var(--r1);padding:8px 14px;font-size:12.5px;font-weight:600;box-shadow:none;background:var(--gold);color:#1b1608}\n.btn.ghost{background:var(--card2);color:var(--tx)}\n.stats{display:flex;margin-top:8px;background:var(--card);border:1px solid var(--line);border-radius:var(--r2);gap:0;padding:10px 0}\n.stat{flex:1;background:none;border:0;border-radius:0;padding:0 4px;border-inline-start:1px solid var(--line)}\n.stat:first-child{border-inline-start:0}\n.stat b{font-size:15px;font-weight:700;color:var(--tx);line-height:1.3}.stat span{line-height:1.3}\n.stat span{font-size:10.5px}\n.sec{margin:20px 4px 8px;font-size:11.5px;color:var(--mut);font-weight:600;letter-spacing:.2px}\n.grp{background:var(--card);border:1px solid var(--line);border-radius:var(--r2);overflow:hidden}\n.tool{display:flex;align-items:center;gap:12px;padding:9px 12px;cursor:pointer;transition:background .15s;border-top:1px solid var(--line)}\n.tool:first-child{border-top:0}\n.tool:active{background:var(--card2)}\n.tool .ti{width:32px;height:32px;border-radius:10px;background:var(--card2);color:var(--gold);display:grid;place-items:center;flex:none}\n.tool .tx{flex:1;min-width:0;line-height:1.4}.tool .tx b,.tool .tx span{line-height:1.4}\n.tool b{display:block;font-size:13.5px;font-weight:600}\n.tool span{display:block;font-size:11.5px;color:var(--mut);margin-top:1px}\n.tool .ch{color:var(--mut);opacity:.6;flex:none}\n/* tabs */\n.tabs{padding:6px 8px calc(6px + max(env(safe-area-inset-bottom),var(--sab)));background:rgba(14,15,19,.92);border-top:1px solid var(--line);gap:0}\n.tab{background:none!important;border-radius:0;padding:5px 0;font-size:10.5px;font-weight:600;color:var(--mut);position:relative}\n.tab i{width:20px;height:20px;margin:0 auto 2px}\n.tab.on{color:var(--gold2)}\n.tab.on::before{content:\"\";position:absolute;top:-7px;left:34%;right:34%;height:2px;border-radius:2px;background:var(--gold)}\n/* lists, rows */\n.row{border-radius:var(--r2);padding:11px 12px;margin-bottom:8px;gap:10px}\n.row .m b{font-size:13.5px}\n.row .m span{font-size:11.5px}\n.ico{width:34px;height:34px;border-radius:10px;font-size:16px}\n.sm{width:32px;height:32px;border-radius:10px;background:transparent;border:1px solid var(--line)}\n.empty{padding:44px 20px;font-size:13px;color:var(--mut)}\n.tot,.dc,.lg,.sum,.fc{border-radius:var(--r2);background:var(--card);border:1px solid var(--line)}\n.sum{background:var(--card)}\n.sum .t b,.tot b{font-size:24px;color:var(--tx)}\n.seg{background:var(--card);border:1px solid var(--line);border-radius:var(--r2);padding:3px;gap:2px;margin:6px 0 12px}\n.seg button{border-radius:11px;padding:7px 2px;font-size:11px;font-weight:600}\n.seg button.on{background:var(--card2);color:var(--gold2);box-shadow:none}\n.fil button{border-radius:99px;padding:5px 12px;font-size:11.5px}\n.fil button.on{background:var(--card2);border-color:var(--line);color:var(--gold2)}\n.pill{font-size:10.5px;padding:2px 9px}\n.dc .h b{font-size:14px}\n/* chat */\n.cbar{padding:8px 14px 6px;border-bottom:1px solid var(--line)}\n.cbar .ttl b{font-size:14px;font-weight:600;color:var(--tx)}\n.cbar .sm.i{width:34px;height:34px;border:0;background:transparent;color:var(--mut)}\n.runb{font-size:10.5px;padding:1px 8px;border-color:rgba(207,174,99,.35)}\n.mc{padding:14px 14px 8px;gap:8px}\n.b{max-width:88%;padding:9px 13px;border-radius:var(--r3);font-size:14px;line-height:1.7}\n.b.u{background:rgba(207,174,99,.16);color:var(--tx);border:1px solid rgba(207,174,99,.22);font-weight:500;border-bottom-right-radius:6px}\n.b.a{background:var(--card);border:1px solid var(--line);border-bottom-left-radius:6px}\n.chip{border-radius:99px;padding:6px 12px;font-size:12px;border-color:var(--line);color:var(--gold2);background:var(--card)}\n.comp{padding:8px 12px calc(10px);gap:6px;align-items:flex-end;background:var(--bg);border-top:1px solid var(--line)}\n.comp textarea{border-radius:20px;min-height:40px;padding:9px 14px;font-size:14px;background:var(--card);border-color:var(--line)}\n.comp textarea:focus{border-color:rgba(207,174,99,.5)}\n.send{width:40px;height:40px;background:var(--gold);color:#1b1608}\n.send.mic{background:transparent;border:0;color:var(--mut)}\n.send.mic.rec{background:#e5484d;color:#fff}\n.sheet{background:var(--card);border-radius:20px 20px 0 0}\n.sheet h3{color:var(--tx);font-size:14px}\n#p-chat.on{bottom:calc(60px + max(env(safe-area-inset-bottom),var(--sab)))}\n.welc{border-radius:var(--r2);border-color:var(--line);padding:12px}\n.call .av2{line-height:1.5;padding-top:10px;box-sizing:border-box}.call .cp2{scrollbar-width:none;-webkit-mask-image:linear-gradient(to bottom,transparent,#000 22%);mask-image:linear-gradient(to bottom,transparent,#000 22%);padding-top:18px}.call .cp2::-webkit-scrollbar{display:none}.call .lat{color:var(--gold2);opacity:.85}\n.b{padding:10px 14px;border-radius:18px;line-height:1.8;max-width:86%}\n.mc{gap:10px;padding:14px 14px 8px}\n.spk{display:flex;width:30px;height:24px;margin:2px 0 -6px;padding:0;opacity:.4;align-items:center;justify-content:flex-end;cursor:pointer}.spk svg{width:15px;height:15px}\n.comp{align-items:center;gap:4px;padding:8px 10px 10px}\n.comp textarea{min-height:42px;border-radius:21px;padding:10px 16px;font-size:14.5px;line-height:1.5}\n.send{width:42px;height:42px;display:grid;place-items:center;padding:0}.send svg{width:19px;height:19px}\n.send.mic{width:40px;height:40px;background:transparent;border:0;color:var(--mut)}.send.mic svg{width:20px;height:20px}\n.cbar .sm.i{width:40px;height:40px;display:grid;place-items:center}.cbar .sm.i svg{width:20px;height:20px}\n.logo{width:44px;height:44px;border-radius:12px;overflow:hidden;display:block;padding:0;background:#0a0b0f;border:1px solid rgba(207,174,99,.28)}\n.call .av2{width:128px;height:128px;border-radius:32px;overflow:hidden;padding:0;background:#0a0b0f;border:1px solid rgba(207,174,99,.35)}\n.call .av2 svg{display:block}\n</style></head><body>\n<div class=\"top\"><div class=\"logo\"><svg viewBox=\"0 0 512 512\" width=\"100%\" height=\"100%\"><defs><linearGradient id=\"mg\" gradientUnits=\"userSpaceOnUse\" x1=\"140\" y1=\"132\" x2=\"372\" y2=\"380\"><stop offset=\"0\" stop-color=\"#f1d98f\"/><stop offset=\"1\" stop-color=\"#b8903c\"/></linearGradient></defs><g fill=\"url(#mg)\"><rect x=\"140\" y=\"132\" width=\"232\" height=\"46\" rx=\"10\"/><rect x=\"140\" y=\"233\" width=\"170\" height=\"46\" rx=\"10\"/><rect x=\"140\" y=\"334\" width=\"232\" height=\"46\" rx=\"10\"/><rect x=\"140\" y=\"132\" width=\"46\" height=\"248\" rx=\"10\"/></g></svg></div><div class=\"hi\"><h1 id=\"hi\">إرث</h1><p id=\"hip\">مساعدك الشخصي</p></div></div>\n\n<div class=\"page on\" id=\"p-home\">\n <div class=\"hero\" id=\"hero\"><div><small>كمّل من وقفت</small><b id=\"heroT\">ابدأ محادثة جديدة</b></div><button class=\"btn\" onclick=\"show('chat')\">افتح</button></div>\n <div class=\"stats\" id=\"stats\"></div>\n <div id=\"tools\"></div>\n <div style=\"text-align:center;font-size:11px;opacity:.55;margin:18px 0 8px\"><a href=\"/terms\" target=\"_blank\" style=\"color:inherit\">الشروط (مسودة)</a> · <a href=\"/privacy\" target=\"_blank\" style=\"color:inherit\">الخصوصية (مسودة)</a></div>\n</div>\n<div class=\"page\" id=\"p-chat\"><div class=\"cbar\"><button class=\"sm i\" id=\"bk\" onclick=\"goBack()\" aria-label=\"رجوع\" style=\"display:none\"><span data-i=\"back\" data-s=\"18\"></span></button><button class=\"ttl\" onclick=\"openSheet()\"><b id=\"ctitle\">محادثة جديدة</b><span data-i=\"chev\" data-s=\"15\"></span><span id=\"runb\" class=\"runb\" style=\"display:none\"></span></button><button class=\"sm i\" onclick=\"startCall()\" aria-label=\"مكالمة\"><span data-i=\"phone\" data-s=\"17\"></span></button><button class=\"sm i\" onclick=\"newChat()\" aria-label=\"محادثة جديدة\"><span data-i=\"plus\" data-s=\"18\"></span></button></div><div id=\"strip\" class=\"strip\" style=\"display:none\"></div><div id=\"msgs\"></div>\n<div class=\"comp\"><input type=\"file\" id=\"fil\" style=\"display:none\" accept=\"image/*,.csv,.tsv,.xlsx,.xlsm,.json,.txt,.docx,.pdf,.md,.dxf\" onchange=\"pickF(this)\"><button class=\"send mic\" onclick=\"document.getElementById('fil').click()\" aria-label=\"إرفاق\"><span data-i=\"paper\" data-s=\"18\"></span></button><textarea id=\"inp\" rows=\"1\" placeholder=\"اكتب لإرث...\"></textarea><button class=\"send mic\" id=\"micb\" onclick=\"dictate()\"><span data-i=\"mic\" data-s=\"18\"></span></button><button class=\"send\" onclick=\"sendT()\"><span data-i=\"send\" data-s=\"20\"></span></button></div></div>\n<div class=\"page\" id=\"p-hist\"><div class=\"sec\">محادثاتك</div><div id=\"histL\"></div></div>\n<div class=\"page\" id=\"p-work\">\n <div class=\"seg\" id=\"seg\"><button data-w=\"exp\" class=\"on\"><span data-i=\"wallet\" data-s=\"17\"></span>مصاريف</button><button data-w=\"deal\"><span data-i=\"deal\" data-s=\"17\"></span>صفقات</button><button data-w=\"cli\"><span data-i=\"user\" data-s=\"17\"></span>عملاء</button><button data-w=\"rem\"><span data-i=\"bell\" data-s=\"17\"></span>تذكيرات</button></div>\n <div id=\"w-exp\" class=\"w on\"></div><div id=\"w-deal\" class=\"w\"></div><div id=\"w-cli\" class=\"w\"></div><div id=\"w-rem\" class=\"w\"></div>\n</div>\n\n<div class=\"tabs\">\n <div class=\"tab on\" data-p=\"home\"><i data-i=\"home\"></i>الرئيسية</div>\n <div class=\"tab\" data-p=\"chat\"><i data-i=\"chat\"></i>الشات</div>\n <div class=\"tab\" data-p=\"hist\"><i data-i=\"clock\"></i>السجل</div>\n <div class=\"tab\" data-p=\"work\"><i data-i=\"brief\"></i>شغلي</div>\n</div>\n<script>\nvar TG=window.Telegram&&Telegram.WebApp;if(TG){TG.ready();TG.expand();try{TG.requestFullscreen()}catch(e){}try{TG.disableVerticalSwipes()}catch(e){}try{TG.setHeaderColor('#0a0b0f');TG.setBackgroundColor('#0a0b0f')}catch(e){}}\n\nfunction insets(){var s=(TG&&TG.safeAreaInset)||{},c=(TG&&TG.contentSafeAreaInset)||{};var t=(s.top||0)+(c.top||0),b=(s.bottom||0)+(c.bottom||0);if(TG&&TG.isFullscreen&&t<60)t=Math.max(t,76);var SM=/[?&]sat=(\\d+)/.exec(Q);if(SM)t=+SM[1];var r=document.documentElement.style;r.setProperty('--sat',t+'px');r.setProperty('--sab',b+'px')}\nif(TG){insets();['safeAreaChanged','contentSafeAreaChanged','fullscreenChanged','viewportChanged'].forEach(function(ev){try{TG.onEvent(ev,insets)}catch(e){}});setTimeout(insets,400);setTimeout(insets,1500)}\nvar IC={back:'<path d=\"M5 12h14M13 6l6 6-6 6\"/>',chevl:'<path d=\"M15 6l-6 6 6 6\"/>',poem:'<path d=\"M20 4c-6 0-11 4-12 11l-2 5 5-2c7-1 11-6 11-12zM9 15l6-6\"/>',chart:'<path d=\"M5 20V10M12 20V4M19 20v-7\"/>',chev:'<path d=\"M6 9l6 6 6-6\"/>',vol:'<path d=\"M4 9v6h4l5 4V5L8 9H4zM16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12\"/>',stop:'<rect x=\"6\" y=\"6\" width=\"12\" height=\"12\" rx=\"2\"/>',mic:'<rect x=\"9\" y=\"3\" width=\"6\" height=\"11\" rx=\"3\"/><path d=\"M5 11a7 7 0 0014 0M12 18v3\"/>',micoff:'<rect x=\"9\" y=\"3\" width=\"6\" height=\"11\" rx=\"3\"/><path d=\"M5 11a7 7 0 0014 0M12 18v3M4 4l16 16\"/>',list:'<path d=\"M4 6h16M4 12h16M4 18h10\"/>',file2:'',home:'<path d=\"M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z\"/>',chat:'<path d=\"M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12z\"/>',clock:'<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 7v5l3 2\"/>',brief:'<rect x=\"3\" y=\"7\" width=\"18\" height=\"13\" rx=\"2\"/><path d=\"M9 7V5a2 2 0 012-2h2a2 2 0 012 2v2M3 13h18\"/>',image:'<rect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"3\"/><circle cx=\"9\" cy=\"10\" r=\"1.6\"/><path d=\"M21 16l-5-5-8 8\"/>',search:'<circle cx=\"11\" cy=\"11\" r=\"7\"/><path d=\"M20 20l-4-4\"/>',file:'<path d=\"M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z\"/><path d=\"M14 3v5h5M9 13h6M9 17h6\"/>',table:'<rect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"2\"/><path d=\"M3 10h18M3 15h18M9 4v16\"/>',doc:'<path d=\"M5 4h14v16H5z\"/><path d=\"M8 9h8M8 13h8M8 17h5\"/>',globe:'<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18\"/>',video:'<rect x=\"3\" y=\"6\" width=\"13\" height=\"12\" rx=\"2\"/><path d=\"M16 10l5-3v10l-5-3z\"/>',code:'<path d=\"M8 8l-5 4 5 4M16 8l5 4-5 4M14 5l-4 14\"/>',edit:'<path d=\"M4 20h4L19 9l-4-4L4 16z\"/><path d=\"M13 7l4 4\"/>',user:'<circle cx=\"12\" cy=\"8\" r=\"4\"/><path d=\"M4 21c0-4 4-6 8-6s8 2 8 6\"/>',bell:'<path d=\"M6 17V11a6 6 0 1112 0v6l2 2H4z\"/><path d=\"M10 21h4\"/>',wallet:'<rect x=\"3\" y=\"6\" width=\"18\" height=\"14\" rx=\"3\"/><path d=\"M3 10h18M16 15h2\"/>',deal:'<path d=\"M3 12l5-5 4 3 5-4 4 3v6l-5 4-4-2-5 3-4-3z\"/>',plus:'<path d=\"M12 5v14M5 12h14\"/>',trash:'<path d=\"M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13\"/>',down:'<path d=\"M12 4v11M7 10l5 5 5-5M5 20h14\"/>',send:'<path d=\"M3 11l18-8-8 18-2-8z\"/>',check:'<path d=\"M5 12l5 5 9-10\"/>',x:'<path d=\"M6 6l12 12M18 6L6 18\"/>',phone:'<path d=\"M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z\"/>',spark:'<path d=\"M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z\"/>',paper:'<path d=\"M20 12l-8 8a5 5 0 01-7-7l9-9a3.500 3.500 0 015 5l-9 9a2 2 0 01-3-3l8-8\"/>',work:'<rect x=\"3\" y=\"3\" width=\"8\" height=\"8\" rx=\"2\"/><rect x=\"13\" y=\"3\" width=\"8\" height=\"8\" rx=\"2\"/><rect x=\"3\" y=\"13\" width=\"8\" height=\"8\" rx=\"2\"/><rect x=\"13\" y=\"13\" width=\"8\" height=\"8\" rx=\"2\"/>'};\nfunction ic(n,s){return '<svg class=\"ic\" width=\"'+(s||22)+'\" height=\"'+(s||22)+'\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\">'+(IC[n]||'')+'</svg>'}\nvar Q=location.search||'';\nvar ADM=(/[?&]adm=([^&]+)/.exec(location.search||'')||[])[1]||'';\nvar DEV='';try{var hm=/[#&]d=([0-9a-f]{64})/.exec(location.hash||'');if(hm){localStorage.setItem('erth_dev',hm[1]);try{history.replaceState(null,'',location.pathname+location.search)}catch(e){}}DEV=localStorage.getItem('erth_dev')||''}catch(e){}\nvar INTG=!!(TG&&TG.initData);var STANDALONE=(window.matchMedia&&matchMedia('(display-mode: standalone)').matches)||navigator.standalone===true;\nfunction ah(){var h={};if(TG&&TG.initData)h['X-Init']=TG.initData;else if(DEV)h['X-Dev']=DEV;if(ADM)h['x-admin']=decodeURIComponent(ADM);return h}\nif('serviceWorker' in navigator&&!INTG){try{navigator.serviceWorker.register('/sw.js')}catch(e){}}\nvar DIP=null;window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();DIP=e});\nfunction gate(){if(INTG||DEV||ADM||/demo=1/.test(Q))return false;var g=document.createElement('div');g.style.cssText='position:fixed;inset:0;z-index:99;background:#0a0b0f;color:#f2efe6;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:28px;text-align:center;font-family:Cairo,system-ui';g.innerHTML='<img src=\"/icon-192.png\" width=\"84\" height=\"84\" style=\"border-radius:22px;margin-bottom:16px\"><b style=\"font-size:18px;margin-bottom:8px\">الجهاز ده لسه مش مربوط</b><div style=\"color:#8d909c;font-size:13.5px;line-height:1.9;max-width:300px\">افتح إرث من تليجرام، وادوس <b style=\"color:#f3dc9b\">ثبّت على موبايلك</b> في الصفحة الرئيسية، وهيظهرلك <b style=\"color:#f3dc9b\">كود قصير</b>. اكتبه هنا (أو الصق اللينك).</div><input id=\"gl\" dir=\"ltr\" placeholder=\"الكود (XXXX-XXXX) أو الرابط\" style=\"margin-top:16px;width:100%;max-width:320px;padding:11px 12px;border-radius:12px;border:1px solid #262a37;background:#14161d;color:#f2efe6;font-size:13px\"><button id=\"glb\" style=\"margin-top:10px;border:0;border-radius:12px;padding:10px 22px;font:700 14px Cairo,system-ui;background:linear-gradient(135deg,#f3dc9b,#d9b45a);color:#201a08\">ربط</button>';g.querySelector('#glb').onclick=function(){var v=g.querySelector('#gl').value||'';var m=/d=([0-9a-f]{64})/.exec(v);var inp=g.querySelector('#gl');if(m){try{localStorage.setItem('erth_dev',m[1])}catch(e){}location.reload();return}var c=v.toUpperCase().replace(/[^A-Z0-9]/g,'');if(c.length!==8){inp.style.borderColor='#ef6b6b';return}inp.style.borderColor='#262a37';fetch('/app/redeem',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({c:c})}).then(function(r){return r.json()}).then(function(j){if(j&&j.t){try{localStorage.setItem('erth_dev',j.t)}catch(e){}location.reload()}else{inp.style.borderColor='#ef6b6b';inp.value='';inp.placeholder='الكود غلط أو انتهى، اطلب كود جديد'}}).catch(function(){inp.placeholder='مفيش نت، جرّب تاني'})};document.body.appendChild(g);return true}\n\n/* ---- emulator: every preview runs in its own sandboxed iframe (opaque origin: no access to the app, its storage or tokens) ---- */\nvar EMU={tabs:[],cur:-1,n:0,el:null};\nfunction emuEsc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;')}\nfunction emuMime(n){var e=(n.split('.').pop()||'').toLowerCase();return({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',svg:'image/svg+xml',webp:'image/webp',ico:'image/x-icon',mp3:'audio/mpeg',wav:'audio/wav',mp4:'video/mp4',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf',json:'application/json',txt:'text/plain'})[e]||'application/octet-stream'}\nfunction emuIsText(n){return /\\.(html?|css|js|mjs|json|txt|svg|md|xml)$/i.test(n)}\nfunction emuB64(buf){var b='',u=new Uint8Array(buf),i;for(i=0;i<u.length;i+=8192)b+=String.fromCharCode.apply(null,u.subarray(i,i+8192));return btoa(b)}\nasync function emuUnzip(buf){var dv=new DataView(buf),u8=new Uint8Array(buf),i=buf.byteLength-22,out=[];while(i>=0&&dv.getUint32(i,true)!==0x06054b50)i--;if(i<0)throw new Error('zip');var cnt=dv.getUint16(i+10,true),off=dv.getUint32(i+16,true),dec=new TextDecoder();\n for(var k=0;k<cnt&&out.length<300;k++){if(dv.getUint32(off,true)!==0x02014b50)break;var meth=dv.getUint16(off+10,true),cs=dv.getUint32(off+20,true),nl=dv.getUint16(off+28,true),el=dv.getUint16(off+30,true),cl=dv.getUint16(off+32,true),lo=dv.getUint32(off+42,true),name=dec.decode(u8.subarray(off+46,off+46+nl));off+=46+nl+el+cl;\n  if(/\\/$/.test(name)||/^__MACOSX|\\.DS_Store/.test(name))continue;var ln=dv.getUint16(lo+26,true),le=dv.getUint16(lo+28,true),ds=lo+30+ln+le,raw=u8.subarray(ds,ds+cs),data;\n  if(meth===0)data=raw.slice().buffer;else if(meth===8){var st=new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));data=await new Response(st).arrayBuffer()}else continue;\n  if(data.byteLength>3e6)continue;out.push({name:name,buf:data})}\n var top=out.length&&out[0].name.split('/')[0];if(top&&out.every(function(f){return f.name.indexOf(top+'/')===0&&f.name.length>top.length+1}))out.forEach(function(f){f.name=f.name.slice(top.length+1)});return out}\nfunction emuLooksBackend(t){return /^\\s*(import\\s+\\w|from\\s+\\w+\\s+import|def\\s+\\w+\\(|print\\(|#include\\s*<|public\\s+class|package\\s+main|<\\?php|#!\\/bin\\/(ba)?sh)/.test(t)&&!/<\\/?(html|body|div|script)/i.test(t)}\nfunction emuBackLang(t,name){var e=((name||'').split('.').pop()||'').toLowerCase();var m={py:'py',c:'c',cpp:'cpp',java:'java',go:'go',rb:'rb',php:'php',sh:'sh'};if(m[e])return m[e];if(/<\\?php/.test(t))return'php';if(/#include\\s*<.*>/.test(t))return /iostream|std::/.test(t)?'cpp':'c';if(/public\\s+class/.test(t))return'java';if(/package\\s+main/.test(t))return'go';if(/^#!\\/bin/.test(t))return'sh';return'py'}\nfunction emuBuild(files){ /* files: [{name, text?, buf?}] -> {html, note} */\n var by={};files.forEach(function(f){by[f.name.replace(/^\\.?\\//,'')]=f});\n function find(ref){ref=ref.split('#')[0].split('?')[0].replace(/^(\\.\\/|\\/)+/,'');if(/^(https?:|data:|blob:|mailto:|tel:|\\/\\/)/i.test(ref)||!ref)return null;if(by[ref])return by[ref];var b=ref.split('/').pop();for(var k in by)if(k.split('/').pop()===b)return by[k];return null}\n function txt(f){return f.text!=null?f.text:new TextDecoder().decode(f.buf)}\n function dataUrl(f){return 'data:'+emuMime(f.name)+';base64,'+(f.buf?emuB64(f.buf):btoa(unescape(encodeURIComponent(f.text))))}\n var main=by['index.html']||by['index.htm']||files.filter(function(f){return /\\.html?$/i.test(f.name)})[0],html;\n if(main){html=txt(main)}else{var css=files.filter(function(f){return /\\.css$/i.test(f.name)}).map(txt).join('\\n'),js=files.filter(function(f){return /\\.m?js$/i.test(f.name)}).map(txt).join('\\n;\\n');html='<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><style>'+css+'</style></head><body><script>'+js.replace(/<\\/script/gi,'<\\\\/script')+'<\\/script></body></html>'}\n html=html.replace(/<link\\b[^>]*>/gi,function(t){var m=/href\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>\"']+))/i.exec(t);if(!m||!/stylesheet/i.test(t))return t;var f=find(m[1]||m[2]||m[3]);if(!f)return t;var c=txt(f).replace(/url\\(\\s*[\"']?([^)\"']+?)[\"']?\\s*\\)/g,function(a,u){var g=find(u);return g?'url('+dataUrl(g)+')':a});return '<style>'+c+'</style>'});\n html=html.replace(/<script\\b([^>]*?)\\bsrc\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>\"']+))([^>]*)><\\/script>/gi,function(t,a,s1,s2,s3,b){var s=s1||s2||s3;var f=find(s);if(!f)return t;return '<script'+(/type\\s*=\\s*[\"']module[\"']/i.test(a+b)?' type=\"module\"':'')+'>'+txt(f).replace(/<\\/script/gi,'<\\\\/script')+'<\\/script>'});\n html=html.replace(/\\b(src|href|poster)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>\"']+))/gi,function(t,k,v1,v2,v3){var v=v1||v2||v3;var f=find(v);if(!f||/\\.(html?|css|m?js)$/i.test(f.name))return t;return k+'=\"'+dataUrl(f)+'\"'});\n html=html.replace(/url\\(\\s*[\"']?([^)\"']+?)[\"']?\\s*\\)/g,function(t,u){var g=find(u);return g&&!/\\.(html?|css|m?js)$/i.test(g.name)?'url('+dataUrl(g)+')':t});\n return html}\nfunction emuShim(id){return '<script>(function(){function f(a){return [].slice.call(a).map(function(x){if(typeof x===\"object\"&&x){try{return JSON.stringify(x)}catch(e){}}return String(x)}).join(\" \")}function s(t,m){try{parent.postMessage({__emu:\"'+id+'\",t:t,m:m},\"*\")}catch(e){}}[\"log\",\"warn\",\"error\",\"info\"].forEach(function(k){var o=console[k];console[k]=function(){s(k,f(arguments));try{o.apply(console,arguments)}catch(e){}}});window.addEventListener(\"error\",function(e){var t=e.target;if(t&&t!==window&&t.tagName){s(\"error\",\"مورد ما اتحملش: \"+(t.src||t.href||t.tagName));return}var m=e.message;if(!m||m===\"Script error.\"){m=\"خطأ في سكربت خارجي (المتصفح بيخبّي تفاصيله). غالباً مكتبة من CDN مش بتتحمل\"}s(\"error\",m+(e.lineno?\" (سطر \"+e.lineno+\")\":\"\"))},true);window.addEventListener(\"unhandledrejection\",function(e){s(\"error\",String(e.reason))})})()<\\/script>'}\nfunction emuMsg(e){var d=e.data;if(!d||!d.__emu)return;EMU.tabs.forEach(function(t){if(t.id===d.__emu&&t.frame&&e.source===t.frame.contentWindow){t.log.push([d.t,String(d.m).slice(0,500)]);if(t.log.length>200)t.log.shift();if(EMU.tabs[EMU.cur]===t)emuLog()}})}\nwindow.addEventListener('message',emuMsg);\nfunction emuOpen(){hap();if(EMU.el){EMU.el.style.display='flex';return}var el=document.createElement('div');el.id='emu';el.style.cssText='position:fixed;inset:0;z-index:70;background:var(--bg,#0a0b0f);color:var(--tx,#f2efe6);display:flex;flex-direction:column;font-family:Cairo,system-ui;padding-top:var(--sat,0px)';\n el.innerHTML='<div style=\"display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--line,#262a37)\"><button id=\"emx\" class=\"btn\" style=\"background:var(--card2,#14161d);color:var(--tx,#f2efe6);border:1px solid var(--line,#262a37)\">إغلاق</button><b style=\"flex:1;font-size:15px;color:#f3dc9b\">المحاكي</b><button id=\"emnew\" class=\"btn\">+ جديد</button></div><div id=\"emtabs\" style=\"display:flex;gap:6px;overflow-x:auto;padding:8px 12px\"></div><div id=\"embody\" style=\"flex:1;min-height:0;display:flex;flex-direction:column\"></div>';document.body.appendChild(el);EMU.el=el;\n el.querySelector('#emx').onclick=function(){el.style.display='none'};el.querySelector('#emnew').onclick=function(){EMU.cur=-1;emuRender()};emuRender()}\nfunction emuRender(){var el=EMU.el;var tb=el.querySelector('#emtabs');tb.innerHTML='';EMU.tabs.forEach(function(t,i){var b=document.createElement('div');b.style.cssText='display:flex;align-items:center;gap:6px;padding:6px 10px;border-radius:12px;white-space:nowrap;font-size:12.5px;border:1px solid '+(i===EMU.cur?'#d9b45a':'var(--line,#262a37)')+';background:var(--card2,#14161d)';b.innerHTML='<span>'+emuEsc(t.name)+'</span><span style=\"color:#ff9b9b;font-size:16px;line-height:1\">\\u00d7</span>';b.firstChild.onclick=function(){EMU.cur=i;emuRender()};b.lastChild.onclick=function(){if(t.frame)t.frame.src='about:blank';EMU.tabs.splice(i,1);EMU.cur=Math.min(EMU.cur,EMU.tabs.length-1);if(i<EMU.cur)EMU.cur--;emuRender()};tb.appendChild(b)});\n var body=el.querySelector('#embody');body.innerHTML='';if(EMU.cur>=0&&EMU.tabs[EMU.cur]){var t=EMU.tabs[EMU.cur];var bar=document.createElement('div');bar.style.cssText='display:flex;gap:8px;padding:0 12px 8px';bar.innerHTML='<button class=\"btn\" id=\"emre\" style=\"background:var(--card2,#14161d);color:var(--tx,#f2efe6);border:1px solid var(--line,#262a37)\">تحديث</button><span style=\"flex:1;font-size:11.5px;color:#8d909c;align-self:center\">معزول: مفيش وصول لبياناتك أو حسابك</span>';body.appendChild(bar);var wrap=document.createElement('div');wrap.style.cssText='flex:1;min-height:0;margin:0 12px;border-radius:14px;overflow:hidden;background:#fff;border:1px solid var(--line,#262a37)';wrap.appendChild(t.frame);body.appendChild(wrap);var lg=document.createElement('div');lg.id='emlog';lg.style.cssText='height:96px;overflow:auto;margin:8px 12px 12px;padding:8px;border-radius:12px;background:#0f1117;border:1px solid var(--line,#262a37);font:11.5px/1.6 monospace;direction:ltr;text-align:left';body.appendChild(lg);bar.querySelector('#emre').onclick=function(){t.log=[];t.frame.srcdoc=t.doc;emuLog()};emuLog();return}\n var f=document.createElement('div');f.style.cssText='padding:4px 12px 16px;overflow:auto';f.innerHTML='<div style=\"font-size:13px;color:#8d909c;line-height:1.9;margin-bottom:8px\">الصق كود HTML أو CSS أو JavaScript، أو ارفع ملفات (index.html + css + js + صور) أو ملف zip لمشروع كامل. كل معاينة بتشتغل لوحدها في صندوق معزول. كود الباك إند (Python وغيره) مبيشتغلش هنا: بيتبعت للسيرفر.</div><textarea id=\"emta\" dir=\"ltr\" placeholder=\"<h1>أهلاً</h1>\" style=\"width:100%;box-sizing:border-box;height:200px;padding:10px;border-radius:12px;border:1px solid var(--line,#262a37);background:var(--card2,#14161d);color:var(--tx,#f2efe6);font:12.5px/1.5 monospace\"></textarea><div style=\"display:flex;gap:8px;margin-top:10px;flex-wrap:wrap\"><button class=\"btn\" id=\"emrun\">شغّل</button><button class=\"btn\" id=\"emup\" style=\"background:var(--card2,#14161d);color:var(--tx,#f2efe6);border:1px solid var(--line,#262a37)\">ارفع ملفات أو zip</button><button class=\"btn\" id=\"emex\" style=\"background:var(--card2,#14161d);color:var(--tx,#f2efe6);border:1px solid var(--line,#262a37)\">مثال</button></div><input id=\"emfi\" type=\"file\" multiple accept=\".html,.htm,.css,.js,.mjs,.json,.svg,.png,.jpg,.jpeg,.gif,.webp,.zip,.py,.c,.cpp,.java,.go,.rb,.php,.sh,.txt\" style=\"display:none\"><div id=\"emerr\" style=\"margin-top:10px;font-size:12.5px;color:#ff9b9b;line-height:1.8\"></div>';body.appendChild(f);\n f.querySelector('#emrun').onclick=function(){var v=f.querySelector('#emta').value;if(!v.trim())return;emuFromText(v)};f.querySelector('#emup').onclick=function(){f.querySelector('#emfi').click()};f.querySelector('#emfi').onchange=function(){emuFromFiles([].slice.call(this.files))};\n f.querySelector('#emex').onclick=function(){f.querySelector('#emta').value='<!doctype html><html lang=\"ar\" dir=\"rtl\"><body style=\"font-family:sans-serif;text-align:center;padding:40px\"><h1 id=\"t\">العداد: 0</h1><button id=\"b\" style=\"font-size:20px;padding:10px 24px\">+1</button><script>var n=0;document.getElementById(\"b\").onclick=function(){n++;document.getElementById(\"t\").textContent=\"العداد: \"+n;console.log(\"n=\"+n)}<\\/script></body></html>'}}\nfunction emuLog(){var lg=document.getElementById('emlog');var t=EMU.tabs[EMU.cur];if(!lg||!t)return;lg.innerHTML=t.log.length?t.log.map(function(l){return '<div style=\"color:'+(l[0]==='error'?'#ff9b9b':l[0]==='warn'?'#f3dc9b':'#cfd2dc')+'\">'+emuEsc(l[1])+'</div>'}).join(''):'<div style=\"color:#6d7080\">الكونسول فاضي</div>';lg.scrollTop=lg.scrollHeight}\nfunction emuErr(m){var e=document.getElementById('emerr');if(e)e.textContent=m}\nfunction emuStart(name,html){html=html.replace(/<script\\b([^>]*\\bsrc=[\"']https?:[^>]*)>/gi,function(m,a){return /crossorigin/i.test(a)?m:'<script'+a+' crossorigin=\"anonymous\">'});var id='e'+(++EMU.n)+Math.random().toString(36).slice(2,6);var doc=/<head[^>]*>/i.test(html)?html.replace(/<head[^>]*>/i,function(m){return m+emuShim(id)}):emuShim(id)+html;var fr=document.createElement('iframe');fr.setAttribute('sandbox','allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock');fr.setAttribute('referrerpolicy','no-referrer');fr.style.cssText='width:100%;height:100%;border:0;background:#fff';var t={id:id,name:name,frame:fr,doc:doc,log:[]};if(EMU.tabs.length>=5){var o=EMU.tabs.shift();if(o.frame)o.frame.src='about:blank'}EMU.tabs.push(t);EMU.cur=EMU.tabs.length-1;fr.srcdoc=doc;if(EMU.el)emuRender();return t}\nfunction emuBackend(code,name){var lang=emuBackLang(code,name);if(!(typeof go==='function'))return;EMU.el&&(EMU.el.style.display='none');go('>/code ```'+lang+'\\n'+code.slice(0,6000)+'\\n```')}\nfunction emuFromText(v){try{if(emuLooksBackend(v)){emuBackend(v);return}var t=v.trim(),files;if(/^</.test(t)||/<(html|body|div|script|style|h1|p|canvas|button)\\b/i.test(t)){files=[{name:'index.html',text:v}]}else if(/^\\s*([@.#:\\w\\[\\]\\*][^{};]*\\{[^{}]*:[^{}]*;?[^{}]*\\}\\s*)+$/.test(t)&&!/\\b(function|const|let|var|console)\\b/.test(t)){files=[{name:'style.css',text:v}]}else{files=[{name:'app.js',text:v}]}emuStart('معاينة '+(EMU.n+1),emuBuild(files))}catch(e){emuErr('مقدرتش أشغّله: '+e.message)}}\nasync function emuFromFiles(list){try{if(!list.length)return;var files=[],tot=0;for(var i=0;i<list.length;i++){var f=list[i];tot+=f.size;if(tot>8e6){emuErr('الملفات كبيرة (الحد 8 ميجا).');return}var buf=await f.arrayBuffer();if(/\\.zip$/i.test(f.name)){var z=await emuUnzip(buf);z.forEach(function(x){files.push(x)})}else files.push({name:f.name,buf:buf})}\n var back=files.filter(function(f){return /\\.(py|c|cpp|java|go|rb|php|sh)$/i.test(f.name)});var web=files.filter(function(f){return /\\.(html?|css|m?js)$/i.test(f.name)});\n if(!web.length&&back.length){emuBackend(new TextDecoder().decode(back[0].buf),back[0].name);return}\n if(!web.length){emuErr('مفيش ملف HTML أو CSS أو JS في اللي رفعته.');return}\n var nm=(files.find(function(f){return /index\\.html?$/i.test(f.name)})||web[0]).name;emuStart(list.length===1&&!/\\.zip$/i.test(list[0].name)?nm:(/\\.zip$/i.test(list[0].name)?list[0].name:nm),emuBuild(files))}catch(e){emuErr('مقدرتش أقرا الملفات: '+e.message)}}\n\nfunction memSheet(){hap();var bg=document.createElement('div');bg.className='sheetbg';bg.onclick=function(e){if(e.target===bg)bg.remove()};var sh=document.createElement('div');sh.className='sheet';sh.innerHTML='<h3>ذاكرتي</h3><div class=\"cap2\" id=\"mmeta\" style=\"margin:0 6px 8px\">...</div><div style=\"display:flex;gap:8px;margin-bottom:10px\"><input id=\"mq\" placeholder=\"دوّر في اللي فاكره عنك\" style=\"flex:1;padding:10px 12px;border-radius:12px;border:1px solid var(--line);background:var(--card2);color:var(--tx);font:13px Cairo,system-ui\"><button class=\"btn\" id=\"mgo\">بحث</button></div><div id=\"mls\"><div class=\"skel\"></div></div><div class=\"cap2\" style=\"margin:10px 6px\">بحفظ كل كلامك وبرجّع منه وقت الرد الحاجات اللي ليها علاقة بسؤالك بس (مش كله مرة واحدة). البحث بالكلمات، فلو الكلمة مختلفة جرّب مرادفها.</div><button class=\"btn\" id=\"mwipe\" style=\"background:#3a1517;color:#ff9b9b;border:1px solid #5a2326;width:100%\">امسح كل الذاكرة</button>';bg.appendChild(sh);document.body.appendChild(bg);\n var L=sh.querySelector('#mls');\n function row(txt,meta,id){var el=document.createElement('div');el.className='sr';el.innerHTML='<div class=\"m\"><b style=\"font-weight:600;font-size:13px;white-space:normal;line-height:1.7\">'+esc(txt)+'</b><span>'+esc(meta)+'</span></div><button class=\"x\" style=\"background:none;border:0;color:#ff9b9b;font-size:18px;padding:4px 8px\">\\u00d7</button>';el.querySelector('.x').onclick=function(){api('memdel',{id:String(id)}).then(function(){el.remove()})};return el}\n function dt(t){try{return new Date(t).toLocaleDateString('ar-EG',{day:'numeric',month:'numeric'})}catch(e){return ''}}\n function load(q){L.innerHTML='<div class=\"skel\"></div>';api('memlist',{q:q||''}).then(function(d){L.innerHTML='';sh.querySelector('#mmeta').textContent=(d.nu!=null?d.nu+' رسالة من كلامك · ':'')+((d.fn!=null?d.fn:(d.facts||[]).length))+' معلومة';\n  if((d.facts||[]).length){var h=document.createElement('div');h.className='cap2';h.style.margin='4px 6px';h.textContent='معلومات';L.appendChild(h);d.facts.forEach(function(f){L.appendChild(row(f.f,({person:'شخص',pref:'تفضيل',project:'مشروع',decision:'قرار',other:'معلومة'})[f.k]||'معلومة',f.i))})}\n  if(!q&&(d.convs||[]).length){var h3=document.createElement('div');h3.className='cap2';h3.style.margin='8px 6px 4px';h3.textContent='محادثاتك (ملخصات)';L.appendChild(h3);d.convs.forEach(function(c){L.appendChild(row((c.title||'محادثة')+(c.topic?' · '+c.topic:''),(c.open&&c.open.length?'لسه مفتوح: '+c.open.slice(0,2).join('، '):'بدون نقاط مفتوحة'),'cs:'+c.c))})}\n  if((d.hits||[]).length){var h2=document.createElement('div');h2.className='cap2';h2.style.margin='8px 6px 4px';h2.textContent=q?'من كلامك ومن ردودي':'آخر كلامك';L.appendChild(h2);d.hits.forEach(function(x){L.appendChild(row(x.x.slice(0,220),(x.r==='u'?'إنت':'إرث')+' · '+dt(x.t),x.i))})}\n  if(!(d.facts||[]).length&&!(d.hits||[]).length)L.innerHTML='<div class=\"empty\">'+(q?'مفيش حاجة عن الكلمة دي':'لسه مفيش حاجة محفوظة')+'</div>'})}\n sh.querySelector('#mgo').onclick=function(){load(sh.querySelector('#mq').value.trim())};sh.querySelector('#mq').onkeydown=function(e){if(e.key==='Enter')load(this.value.trim())};\n sh.querySelector('#mwipe').onclick=function(){var f=function(){api('memwipe').then(function(){toast('اتمسحت الذاكرة');load('')})};if(TG&&TG.showConfirm)TG.showConfirm('أمسح كل كلامك المحفوظ وكل المعلومات نهائياً؟ مش هتقدر ترجعها.',function(ok){if(ok)f()});else if(confirm('أمسح كل الذاكرة نهائياً؟'))f()};\n load('')}\nfunction instSheet(){hap();var bg=document.createElement('div');bg.className='sheetbg';bg.onclick=function(e){if(e.target===bg)bg.remove()};var sh=document.createElement('div');sh.className='sheet';sh.style.cssText+=';text-align:right';sh.innerHTML='<div style=\"font-weight:800;font-size:15px;margin-bottom:8px\">ثبّت إرث على موبايلك</div><div id=\"ins\" style=\"color:#8d909c;font-size:13px;line-height:1.9\">بجهّز رابط ربط خاص بجهازك...</div>';bg.appendChild(sh);document.body.appendChild(bg);\n api('devlink').then(function(r){var e=document.getElementById('ins');if(!e)return;if(!r||!r.url){e.textContent='معرفتش أجهّز الرابط دلوقتي، جرّب تاني.';return}\n e.innerHTML='<div style=\"color:#f2efe6;margin-bottom:6px\">لو هتثبّت <b>تطبيق الأندرويد</b>: افتحه وهيطلب كود، اكتب الكود ده (صالح 10 دقايق ولمرة واحدة):</div><div id=\"inscode\" dir=\"ltr\" style=\"font:800 26px/1.4 monospace;letter-spacing:3px;text-align:center;background:var(--card2);border:1px solid var(--line);border-radius:12px;padding:8px;color:#f3dc9b;user-select:all;-webkit-user-select:all\">'+(r.code||'')+'</div><div style=\"color:#f2efe6;margin:12px 0 6px\">أو افتح اللينك في المتصفح وثبّت منه (أندرويد: القائمة ⋮ ثم <b>تثبيت التطبيق</b>، آيفون: مشاركة ثم <b>إضافة إلى الشاشة الرئيسية</b>):</div><input id=\"inslk\" readonly dir=\"ltr\" value=\"'+r.url+'\" style=\"width:100%;box-sizing:border-box;padding:9px;border-radius:10px;border:1px solid var(--line);background:var(--card2);color:var(--tx);font-size:11px;user-select:all;-webkit-user-select:all\"><div style=\"display:flex;gap:8px;flex-wrap:wrap;margin-top:10px\"><button class=\"btn\" id=\"insgo\">افتح في المتصفح</button><button class=\"btn\" id=\"inssh\" style=\"background:var(--card2);color:var(--tx);border:1px solid var(--line)\">مشاركة اللينك لنفسك</button><button class=\"btn\" id=\"inscp\" style=\"background:var(--card2);color:var(--tx);border:1px solid var(--line)\">نسخ</button></div><div style=\"margin-top:12px;font-size:12px\">الكود واللينك خاصين بيك ومربوطين بحسابك، متبعتهمش لحد. تقدر تفصل كل الأجهزة من <a href=\"#\" id=\"insrv\" style=\"color:#f3dc9b\">هنا</a>.</div>';\n document.getElementById('insgo').onclick=function(){try{TG.openLink(r.url,{try_browser:true})}catch(x){window.open(r.url,'_blank')}};\n document.getElementById('inssh').onclick=function(){var u='https://t.me/share/url?url='+encodeURIComponent(r.url);try{if(navigator.share){navigator.share({url:r.url}).catch(function(){});return}}catch(x){}try{TG.openTelegramLink(u)}catch(x){window.open(u,'_blank')}};\n document.getElementById('inscp').onclick=function(){var el=document.getElementById('inslk');var done=function(){toast('اتنسخ')};var fb=function(){try{el.focus();el.select();el.setSelectionRange(0,9999);if(document.execCommand('copy'))done();else toast('اضغط ضغطة طويلة على اللينك وانسخه')}catch(x){toast('اضغط ضغطة طويلة على اللينك وانسخه')}};try{navigator.clipboard.writeText(r.url).then(done,fb)}catch(x){fb()}};\n document.getElementById('insrv').onclick=function(ev){ev.preventDefault();api('devrevoke').then(function(z){toast('اتفصلت كل الأجهزة');bg.remove()})}})}\nfunction instCard(){if(!INTG||STANDALONE)return;var h=document.getElementById('tools');if(!h||document.getElementById('instc'))return;var c=document.createElement('div');c.id='instc';c.className='hero';c.innerHTML='<div><small>تطبيق على الموبايل</small><b>ثبّت إرث على موبايلك</b></div><button class=\"btn\" onclick=\"instSheet()\">ثبّت</button>';h.parentNode.insertBefore(c,h)}\nsetTimeout(instCard,600);gate();\nfunction hap(t){try{TG.HapticFeedback.impactOccurred(t||'light')}catch(e){}}\nvar DM={home:{name:'عبدالرحمن',cur:'خطة التسويق للشهر الجاي',hist:12,rem:3,cli:5},history:{items:[{id:'1',title:'خطة التسويق للشهر الجاي',n:24,when:'٢٩ نوفمبر',cur:true},{id:'2',title:'مراجعة عقد الإيجار',n:9,when:'٢٨ نوفمبر'},{id:'3',title:'فكرة مشروع قهوة',n:31,when:'٢٥ نوفمبر'}]},exp:{recent:[{d:'2026-11-29',a:150,c:'أكل',n:'غدا'},{d:'2026-11-28',a:60,c:'مواصلات',n:'أوبر'},{d:'2026-11-27',a:900,c:'فواتير',n:'كهرباء'}],n:14,total:6840,cats:[['أكل',2900],['مواصلات',1800],['فواتير',1500],['ترفيه',640]]},deals:{items:[{id:'a',who:'أحمد سمير',what:'شقة التجمع',v:3000000,comm:75000,st:'open'},{id:'b',who:'منى علي',what:'فيلا الشيخ زايد',v:9500000,comm:190000,st:'won'}],exp:265000,won:190000},clients:{items:[{n:'أحمد سمير',ph:'01001234567',need:'شقة ٣ غرف في التجمع'},{n:'منى علي',ph:'01221234567',need:'فيلا'}]},rem:{items:[{text:'اكلم أحمد بخصوص العقد',at:1,when:'بكرة الساعة ٥ العصر'}]},newconv:{id:'n'+Date.now()},jobs:{items:[{jid:'x',cid:'1',kind:'xlsx',st:'run'}]},conv:{title:'خطة التسويق للشهر الجاي',log:[{r:'u',x:'/imagine هرم من زجاج'},{r:'a',x:'',m:[{kind:'photo',bid:'d',demo:\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='600' height='400'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='%23f3dc9b'/><stop offset='1' stop-color='%231b1e28'/></linearGradient></defs><rect width='600' height='400' fill='url(%23g)'/><polygon points='300,60 480,330 120,330' fill='rgba(255,255,255,.25)' stroke='white'/></svg>\"}]},{r:'u',x:'اعمللي إكسل مصاريف'},{r:'a',x:'✅ خلص إكسل',m:[{kind:'doc',bid:'x',name:'مصاريف_الفيلا.xlsx',size:48200},{kind:'doc',bid:'y',name:'report.pdf',size:910000}]},{r:'a',x:'ده الكود:\\n```python\\nprint(\"hello\")\\n```\\nشغّله بـ `python app.py` أو شوف https://example.com'}]},cur:{title:'خطة التسويق للشهر الجاي',log:[{r:'u',x:'عايز خطة تسويق لمحل ملابس'},{r:'a',x:'**أول حاجة**: حدد الجمهور. بعدها نقسم الميزانية على ٣ قنوات: انستجرام، تيك توك، وإعلانات محلية.'}]}};\nfunction api(a,x){if(/demo=1/.test(Q))return Promise.resolve(DM[a]||{out:[{text:'ده رد تجريبي من إرث',kb:[[{t:'حاجة تانية',d:'m:x'}]]}]});var h=Object.assign({'Content-Type':'application/json'},ah());\n return fetch('/app/api'+Q,{method:'POST',headers:h,body:JSON.stringify(Object.assign({a:a},x||{}))}).then(function(r){return r.json()}).catch(function(){return {error:'net'}})}\nvar _tt;function toast(t){var e=document.getElementById('toast');if(!e){e=document.createElement('div');e.id='toast';document.body.appendChild(e)}e.textContent=t;e.className='toast on';clearTimeout(_tt);_tt=setTimeout(function(){e.className='toast'},2200)}\nfunction esc(s){return String(s==null?'':s).replace(/[&<>\"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[c]})}\nfunction nf(n){return Number(n).toLocaleString('ar-EG')}\nvar TOOLS=[['شغل الموقع والسمسرة',[['>/excel سجل مستندات Document Control لمشروع [اسم المشروع]: أعمدة رقم المستند، العنوان، التخصص، رقم الإصدار، الحالة (معتمد / عليه ملاحظات / مرفوض / تحت المراجعة)، تاريخ الإرسال، تاريخ الرد المطلوب، المراجع، الملاحظات. لوّن الحالات وضيف عمود أيام التأخير بمعادلة.','file','سجل مستندات','Document Control جاهز للتعبئة'],['>/excel جدول حصر كميات BOQ لأعمال [نوع الأعمال]: البند، الوصف، الوحدة، الكمية، سعر الوحدة، الإجمالي بمعادلة، نسبة هالك ٥٪، إجمالي كل قسم وإجمالي عام.','table','حصر كميات','BOQ بمعادلات وإجماليات'],['>عميل جديد: [الاسم] [الرقم] بيدوّر على [نوع الوحدة] في [المنطقة] ميزانيته [المبلغ]','user','عميل جديد','سجّله في قايمة العملاء'],['>صفقة جديدة: [الوحدة] [العميل] [السعر] [العمولة]','deal','صفقة جديدة','سجّل صفقة وعمولتها']]],['اكتب وأنتج',[['/agent','brief','مهمة ذكية','بيبحث وبيحسب وبيجهّز ملفات'],['@emu','brief','محاكي الكود','شغّل HTML/CSS/JS أو zip وشوفه مباشرة'],['@mem','brief','ذاكرتي','كل كلامك محفوظ، ابحث وامسح'],['/pdf','file','ملف PDF','تقرير أو مستند جاهز'],['/word','doc','وورد','مستند منسق'],['/excel','table','إكسل','جداول وحسابات'],['/poem','poem','شعر ونشيد','كلمات فقط']]],['صور وفيديو',[['/imagine','image','صورة من وصف','ارسم أي فكرة'],['/edit','edit','تعديل صورة','بالوصف'],['/video','video','فيديو من صورك','من 2 لـ 10 صور']]],['ابني وحلّل',[['/site','globe','موقع أو أداة','صفحة كاملة تشتغل'],['/code','code','كود','اكتب وشغّل'],['@file','chart','تحليل ملف','CSV وإكسل وPDF']]],['اعرف',[['/search','search','بحث في النت','إجابة بمصادر']]]];\nfunction go(cmd){hap('medium');if(cmd.charAt(0)==='>'){var pf=cmd.slice(1);show('chat');newChat().then(function(){var i=document.getElementById('inp');i.value=pf;i.focus();i.style.height='46px';i.style.height=Math.min(i.scrollHeight,120)+'px'});return}if(cmd==='@emu'){emuOpen();return}if(cmd==='@mem'){memSheet();return}if(cmd==='@file'){show('chat');document.getElementById('fil').click();return}show('chat');newChat().then(function(){if(cmd)sendText(cmd,CID)})}\ndocument.getElementById('tools').innerHTML=TOOLS.map(function(g){return '<div class=\"sec\">'+g[0]+'</div><div class=\"grp\">'+g[1].map(function(t){return '<div class=\"tool\" data-c=\"'+t[0].replace(/\"/g,'&quot;')+'\" onclick=\"go(this.dataset.c)\"><div class=\"ti\">'+ic(t[1],18)+'</div><div class=\"tx\"><b>'+t[2]+'</b><span>'+t[3]+'</span></div><div class=\"ch\">'+ic('chevl',16)+'</div></div>'}).join('')+'</div>'}).join('');\nvar NAV=['home'];\nfunction show(p,fb){if(!fb){if(p==='home')NAV=['home'];else{var k=NAV.indexOf(p);if(k>=0)NAV=NAV.slice(0,k+1);else NAV.push(p)}}show0(p);updBack()}\nfunction updBack(){var on=NAV.length>1;var b=document.getElementById('bk');if(b)b.style.display=NAV.length>1&&NAV[NAV.length-1]==='chat'?'':'none';try{if(TG&&TG.BackButton){if(on)TG.BackButton.show();else TG.BackButton.hide()}}catch(e){}}\nfunction goBack(){var sb=document.querySelector('.sheetbg');if(sb){sb.remove();return true}if(CALL)return true;if(NAV.length>1){NAV.pop();hap('light');show(NAV[NAV.length-1],true);return true}try{if(TG)TG.close()}catch(e){}return false}\ntry{if(TG&&TG.BackButton)TG.BackButton.onClick(goBack)}catch(e){}\nfunction show0(p){document.querySelectorAll('.page').forEach(function(e){e.classList.toggle('on',e.id==='p-'+p)});document.querySelectorAll('.tab').forEach(function(e){e.classList.toggle('on',e.dataset.p===p)});hap('light');window.scrollTo(0,0);document.body.classList.toggle('chatmode',p==='chat');var hh=document.getElementById('hi'),hp=document.getElementById('hip');if(hh){if(!window.HI0)window.HI0=[hh.textContent,hp.textContent];var T={hist:['السجل','كل محادثاتك'],work:['شغلي','مصاريف وصفقات وعملاء وتذكيرات']};if(T[p]){hh.textContent=T[p][0];hp.textContent=T[p][1]}else{hh.textContent=window.HI0[0];hp.textContent=window.HI0[1]}}if(p==='chat')initChat();if(p==='hist')loadHist();if(p==='work')loadWork();}\ndocument.querySelectorAll('.tab').forEach(function(e){e.onclick=function(){show(e.dataset.p)}});\nfunction welcome(d){var w=document.getElementById('welc');var seen=0;try{seen=localStorage.getItem('erth_seen')}catch(e){}if(d.hist||seen){if(w)w.remove();return}if(w)return;w=document.createElement('div');w.id='welc';w.className='welc';w.innerHTML='<button class=\"x\" onclick=\"closeWelc()\">×</button><b>ابدأ من هنا</b><p>اكتب أو كلّمني، وأنا أنفّذ: صور، ملفات، مواقع، تذكيرات وغيرها.</p><div class=\"chips\"><button class=\"chip\" onclick=\"closeWelc();go(\\'\\')\">اسألني أي حاجة</button><button class=\"chip\" onclick=\"closeWelc();go(\\'/imagine\\')\">ارسم صورة</button><button class=\"chip\" onclick=\"closeWelc();go(\\'\\');setTimeout(startCall,900)\">كلّمني صوت</button></div>';var h=document.getElementById('hero');h.parentNode.insertBefore(w,h)}\nfunction closeWelc(){try{localStorage.setItem('erth_seen','1')}catch(e){}var w=document.getElementById('welc');if(w)w.remove()}\nfunction loadHome(){document.getElementById('stats').innerHTML='<div class=\"skel\" style=\"height:58px;margin:0\"></div><div class=\"skel\" style=\"height:58px;margin:0\"></div><div class=\"skel\" style=\"height:58px;margin:0\"></div>';api('home').then(function(d){if(d.error){document.getElementById('stats').innerHTML='<div class=\"neterr\" style=\"grid-column:1/4;padding:10px\">مفيش اتصال دلوقتي · <a href=\"#\" onclick=\"loadHome();return false\" style=\"color:var(--gold2)\">جرّب تاني</a></div>';return}if(d.voice){try{localStorage.setItem('erth_voice',d.voice)}catch(e){}}document.getElementById('hi').textContent=d.name?'أهلاً '+d.name:'أهلاً بيك';welcome(d);\n if(d.cur)document.getElementById('heroT').textContent=d.cur;\n document.getElementById('stats').innerHTML=[['محادثات',d.hist],['تذكيرات',d.rem],['عملاء',d.cli]].map(function(s){return '<div class=\"stat\"><b>'+(s[1]?nf(s[1]):'٠')+'</b><span>'+s[0]+'</span></div>'}).join('')})}\nfunction loadHist(){var L=document.getElementById('histL');L.innerHTML='<div class=\"skel\"></div><div class=\"skel\"></div><div class=\"skel\"></div>';\n api('history').then(function(d){if(d.error){L.innerHTML='<div class=\"neterr\">مفيش اتصال دلوقتي<br><button class=\"btn ghost\" onclick=\"loadHist()\">جرّب تاني</button></div>';return}var a=d.items||[];if(!a.length){L.innerHTML='<div class=\"empty\">'+'<i></i>لسه مفيش محادثات.<br>كل محادثة هتتحفظ هنا تلقائياً.</div>';return}\n L.innerHTML=a.map(function(e){return '<div class=\"row\"><div class=\"ico\">'+ic(e.cur?'check':'chat',18)+'</div><div class=\"m\" onclick=\"openC(\\''+e.id+'\\',\\''+esc(e.title||'').replace(/'/g,'')+'\\')\"><b>'+esc(e.title||'محادثة')+'</b><span>'+esc(e.when)+' · '+nf(e.n)+' رسالة</span></div><button class=\"sm\" onclick=\"exp1(\\''+e.id+'\\')\">'+ic('down',17)+'</button><button class=\"sm bad\" onclick=\"del1(\\''+e.id+'\\')\">'+ic('trash',17)+'</button></div>'}).join('')})}\nfunction exp1(id){hap();api('exportcard',{id:id}).then(function(d){if(!d.m){toast('المحادثة فاضية');return}var go=function(){show('chat');mediaCard(CID,d.m,'نسخة المحادثة');toast('الملف جاهز في الشات')};if(!CID)newChat().then(go);else go()}).catch(function(){toast('حصلت مشكلة، جرّب تاني')})}\nfunction del1(id){var f=function(){api('del',{id:id}).then(loadHist)};if(TG&&TG.showConfirm)TG.showConfirm('أحذف المحادثة نهائياً؟ مش هتقدر ترجعها.',function(ok){if(ok)f()});else if(confirm('أحذف نهائياً؟'))f()}\n\nfunction hydrate(){document.querySelectorAll('[data-i]').forEach(function(e){if(e.dataset.d)return;e.dataset.d=1;e.innerHTML=ic(e.dataset.i,+e.dataset.s||22)})}\nvar COLS=['#d9b45a','#6ea8ff','#4fd18b','#ef8f6b','#b58cff','#6ee0e0'];\nvar WS='exp';\ndocument.getElementById('seg').addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;WS=b.dataset.w;hap();wsel()});\nfunction wsel(){document.querySelectorAll('#seg button').forEach(function(x){x.classList.toggle('on',x.dataset.w===WS)});document.querySelectorAll('.w').forEach(function(x){x.classList.toggle('on',x.id==='w-'+WS)});}\nfunction addVia(prefill){hap('medium');show('chat');var i=document.getElementById('inp');i.value=prefill;i.focus();}\nfunction emptyW(el,ico,t,btn,pf){el.innerHTML='<div class=\"empty\"><div style=\"color:var(--gold);margin-bottom:10px;display:grid;place-items:center\">'+ic(ico,44)+'</div>'+t+'</div><button class=\"btn addb\" onclick=\"addVia(\\''+pf+'\\')\">'+ic('plus',18)+' '+btn+'</button>'}\nfunction donut(cats,total){var r=42,c=2*Math.PI*r,o=0,s='<svg class=\"donut\" width=\"110\" height=\"110\" viewBox=\"0 0 110 110\"><circle cx=\"55\" cy=\"55\" r=\"'+r+'\" fill=\"none\" stroke=\"#1b1e28\" stroke-width=\"13\"/>';cats.slice(0,6).forEach(function(k,i){var l=k[1]/total*c;s+='<circle cx=\"55\" cy=\"55\" r=\"'+r+'\" fill=\"none\" stroke=\"'+COLS[i%6]+'\" stroke-width=\"13\" stroke-dasharray=\"'+l+' '+(c-l)+'\" stroke-dashoffset=\"'+(-o)+'\" transform=\"rotate(-90 55 55)\"/>';o+=l});return s+'</svg>'}\nfunction wapi(a,id){var el=document.getElementById(id);el.innerHTML='<div class=\"skel\"></div><div class=\"skel\"></div>';return api(a).then(function(d){if(d&&!d.error)return d;el.innerHTML='<div class=\"neterr\">مفيش اتصال دلوقتي<br><button class=\"btn ghost\" onclick=\"loadWork()\">جرّب تاني</button></div>';return new Promise(function(){})})}\nfunction loadWork(){wsel();\n wapi('exp','w-exp').then(function(d){var E=document.getElementById('w-exp');if(!d.n){emptyW(E,'wallet','لسه مفيش مصاريف الشهر ده.<br>اكتب «صرفت 150 على غدا» أو ابعت صورة إيصال.','سجّل مصروف','صرفت  على ');return}\n  var days=new Date().getDate();E.innerHTML='<div class=\"sum\">'+donut(d.cats,d.total)+'<div class=\"t\"><b>'+nf(d.total)+'</b><span>جنيه · مصاريف الشهر</span><br><span>متوسط يومي '+nf(Math.round(d.total/days))+' · '+nf(d.n)+' عملية</span></div></div><div class=\"legend\">'+d.cats.map(function(c,i){return '<div class=\"lg\"><i style=\"background:'+COLS[i%6]+'\"></i>'+esc(c[0])+'<b>'+nf(c[1])+'</b><em>'+Math.round(c[1]/d.total*100)+'٪</em></div>'}).join('')+'</div>'+(d.recent&&d.recent.length?'<div class=\"sec\" style=\"margin-top:6px\">آخر العمليات</div>'+d.recent.map(function(x){return '<div class=\"row\"><div class=\"ico\">'+ic('wallet',18)+'</div><div class=\"m\"><b>'+esc(x.n||x.c)+'</b><span>'+esc(x.c)+' · '+esc(x.d.slice(5).replace('-','/'))+'</span></div><b style=\"color:var(--gold2)\">'+nf(x.a)+'</b></div>'}).join(''):'')+'<button class=\"btn addb\" onclick=\"addVia(\\'صرفت  على \\')\">'+ic('plus',18)+' سجّل مصروف</button>'});\n wapi('deals','w-deal').then(function(d){var D=document.getElementById('w-deal');window._deals=d;if(!d.items.length){emptyW(D,'deal','مفيش صفقات لسه.<br>اكتب «صفقة: شقة التجمع للعميل أحمد بـ 3 مليون عمولة 2.5%».','أضف صفقة','صفقة: ');return}drawDeals('all')});\n wapi('clients','w-cli').then(function(d){var C=document.getElementById('w-cli');if(!d.items.length){emptyW(C,'user','مفيش عملاء متسجلين.<br>اكتب «عميل جديد: أحمد 0100... عايز شقة في التجمع».','أضف عميل','عميل جديد: ');return}\n  C.innerHTML=d.items.map(function(x){return '<div class=\"row\"><div class=\"av\">'+esc((x.n||'؟').charAt(0))+'</div><div class=\"m\"><b>'+esc(x.n)+'</b><span>'+esc(x.need||x.ph||'')+'</span></div>'+(x.ph?'<a class=\"sm\" href=\"tel:'+esc(x.ph)+'\">'+ic('phone',17)+'</a>':'')+'</div>'}).join('')+'<button class=\"btn addb\" onclick=\"addVia(\\'عميل جديد: \\')\">'+ic('plus',18)+' أضف عميل</button>'});\n wapi('rem','w-rem').then(function(d){var R=document.getElementById('w-rem');if(!d.items.length){emptyW(R,'bell','مفيش تذكيرات شغالة.<br>قولي «فكرني بكرة الساعة 5 أكلم أحمد».','أضف تذكير','فكرني ');return}\n  R.innerHTML=d.items.map(function(x){return '<div class=\"row rm\"><div class=\"ico\">'+ic('bell',18)+'</div><div class=\"m\"><b>'+esc(x.text)+'</b><span>'+esc(x.when)+'</span></div><button class=\"sm bad\" onclick=\"rdel('+x.at+',this)\" data-t=\"'+esc(x.text)+'\">'+ic('trash',17)+'</button></div>'}).join('')+'<button class=\"btn addb\" onclick=\"addVia(\\'فكرني \\')\">'+ic('plus',18)+' أضف تذكير</button>'})}\nfunction rdel(at,b){var t=b.dataset.t;var f=function(){api('remdel',{at:at,text:t}).then(loadWork)};if(TG&&TG.showConfirm)TG.showConfirm('أحذف التذكير ده؟',function(ok){if(ok)f()});else if(confirm('أحذف التذكير؟'))f()}\nvar DF='all';\nfunction drawDeals(f){DF=f;var d=window._deals,D=document.getElementById('w-deal');var it=d.items.filter(function(x){return f==='all'||x.st===f});\n D.innerHTML='<div class=\"sum\"><div class=\"t\"><b>'+nf(d.exp)+'</b><span>جنيه · عمولة متوقعة</span><br><span>محققة '+nf(d.won)+'</span></div></div><div class=\"fil\">'+[['all','الكل'],['open','شغالة'],['won','اتقفلت'],['lost','ملغية']].map(function(x){return '<button class=\"'+(f===x[0]?'on':'')+'\" onclick=\"drawDeals(\\''+x[0]+'\\')\">'+x[1]+'</button>'}).join('')+'</div>'+(it.length?it.map(function(x){var p=x.st==='won'?'<span class=\"pill ok\">اتقفلت</span>':x.st==='lost'?'<span class=\"pill bad\">ملغية</span>':'<span class=\"pill\">شغالة</span>';return '<div class=\"dc\"><div class=\"h\"><div><b>'+esc(x.what||x.who)+'</b><br><span>'+esc(x.who)+'</span></div>'+p+'</div><div class=\"n\"><div>قيمة الصفقة<b>'+nf(x.v)+'</b></div><div class=\"g\">العمولة<b>'+nf(x.comm)+'</b></div></div>'+(x.st==='open'?'<div class=\"acts\"><button class=\"btn\" onclick=\"ds(\\''+x.id+'\\',\\'won\\')\">'+ic('check',17)+' اتقفلت</button><button class=\"btn ghost\" onclick=\"ds(\\''+x.id+'\\',\\'lost\\')\">'+ic('x',17)+' إلغاء</button></div>':'')+'</div>'}).join(''):'<div class=\"empty\">مفيش صفقات في القسم ده.</div>')+'<button class=\"btn addb\" onclick=\"addVia(\\'صفقة: \\')\">'+ic('plus',18)+' أضف صفقة</button>'}\nfunction ds(id,s){hap('medium');api('deal',{id:id,s:s}).then(loadWork)}\n\nvar DEMO=/demo=1/.test(Q);\nfunction inl(t){return esc(t).replace(/&lt;(\\/?)(b|i|code|pre)&gt;/g,'<$1$2>').replace(/\\*\\*(.+?)\\*\\*/g,'<b>$1</b>').replace(/`([^`\\n]+)`/g,'<code>$1</code>').replace(/(https?:\\/\\/[^\\s<)]+)/g,'<a href=\"$1\">$1</a>')}\nfunction rich(t){return String(t==null?'':t).split('```').map(function(p,i){if(i%2===1){var c=p.replace(/^[a-zA-Z0-9+#-]*\\n/,'').replace(/\\n$/,'');return '<div class=\"code\"><button class=\"cp\" onclick=\"cpy(this)\">نسخ</button><pre>'+esc(c)+'</pre></div>'}return blk(p.replace(/^\\n+|\\n+$/g,''))}).join('')}\nfunction pv(s){return String(s||'').replace(/<[^>]*>/g,'').replace(/\\*\\*|`|^#+\\s*/g,'').replace(/\\|/g,' ').replace(/\\s+/g,' ').trim().slice(0,90)}\nfunction blk(p){var L=p.split('\\n'),o=[],i=0;while(i<L.length){var l=L[i];if(/^\\s*\\|.*\\|\\s*$/.test(l)){var rows=[];while(i<L.length&&/^\\s*\\|.*\\|\\s*$/.test(L[i])){if(!/^\\s*\\|[\\s:|-]+\\|\\s*$/.test(L[i]))rows.push(L[i].trim().replace(/^\\||\\|$/g,'').split('|'));i++}o.push('<div class=\"tbw\"><table class=\"tb\">'+rows.map(function(r,ri){return '<tr>'+r.map(function(c){return '<'+(ri?'td':'th')+'>'+inl(c.trim())+'</'+(ri?'td':'th')+'>'}).join('')+'</tr>'}).join('')+'</table></div>');continue}var h=l.match(/^\\s*#{1,6}\\s+(.*)$/);if(h){o.push('<b>'+inl(h[1])+'</b>');i++;continue}var m=l.match(/^\\s*[-*]\\s+(.*)$/);if(m){o.push('• '+inl(m[1]));i++;continue}o.push(inl(l));i++}return o.join('\\n')}\nfunction cpy(b){var t=b.parentNode.querySelector('pre').textContent;try{navigator.clipboard.writeText(t);b.textContent='اتنسخ ✓'}catch(e){var x=document.createElement('textarea');x.value=t;document.body.appendChild(x);x.select();try{document.execCommand('copy');b.textContent='اتنسخ ✓'}catch(_){}x.remove()}hap()}\ndocument.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href^=\"http\"]');if(a&&TG&&TG.openLink){e.preventDefault();TG.openLink(a.href)}});\nfunction fsz(n){if(!n)return '';return n>1048576?nf((n/1048576).toFixed(1))+' ميجا':nf(Math.max(1,Math.round(n/1024)))+' كيلو'}\nfunction murl(m,dl){if(m.demo)return m.demo;var u='/app/file?'+(m.bid?'bid='+m.bid:'fid='+m.fid)+(INTG?'&x='+encodeURIComponent(TG.initData):(DEV?'&d='+DEV:''));if(dl)u+='&n='+encodeURIComponent(m.name||'file');return u}\nfunction dlm(m){var u=location.origin+murl(m,true);if(TG&&TG.downloadFile){try{TG.downloadFile({url:u,file_name:m.name||'file'});return}catch(e){}}window.open(u,'_blank')}\nfunction opm(m){var u=location.origin+murl(m,false);if(TG&&TG.openLink)TG.openLink(u);else window.open(u,'_blank')}\nfunction viewer(m){var v=document.createElement('div');v.className='viewer';v.innerHTML='<img src=\"'+murl(m)+'\"><div style=\"display:flex;gap:10px\"><button class=\"btn\" id=\"vd\">'+ic('down',17)+' تنزيل</button><button class=\"btn ghost\" id=\"vx\">'+ic('x',17)+' إغلاق</button></div>';document.body.appendChild(v);v.querySelector('#vx').onclick=function(){v.remove()};v.querySelector('#vd').onclick=function(){dlm(m)}}\nvar FT={pdf:['#d9534f','PDF'],xlsx:['#2e9d62','XLS'],xls:['#2e9d62','XLS'],csv:['#2e9d62','CSV'],docx:['#3b78d8','DOC'],doc:['#3b78d8','DOC'],pptx:['#e08a3b','PPT'],zip:['#8a6bd6','ZIP'],txt:['#7d8596','TXT'],py:['#4b8bbe','PY'],js:['#d4b100','JS'],html:['#e0623b','WEB'],json:['#7d8596','JSON'],mp4:['#b04bd6','MP4']};\nfunction mediaCard(cid,m,cap){var el=cst(cid).el;var w=document.createElement('div');w.className='mm';var nm=m.name||'';var ext=(nm.split('.').pop()||'').toLowerCase();\n if(m.kind==='photo'){w.innerHTML='<div class=\"pic\"><img loading=\"lazy\" src=\"'+esc(murl(m))+'\"><div class=\"bar2\"><span>'+esc(cap||'صورة')+'</span><span>'+ic('down',15)+'</span></div></div>';w.querySelector('.pic').onclick=function(){hap();viewer(m)}}\n else if(m.kind==='video'){w.innerHTML='<video controls playsinline preload=\"metadata\" src=\"'+esc(murl(m))+'\"></video><div class=\"ab\" style=\"display:flex\"><button class=\"btn ghost\" style=\"padding:6px 12px;font-size:12px\">'+ic('down',15)+' تنزيل</button></div>';w.querySelector('button').onclick=function(){dlm(m)}}\n else if(m.kind==='audio'){w.innerHTML='<audio controls src=\"'+esc(murl(m))+'\"></audio>'}\n else{var t=FT[ext]||['#d9b45a',(ext||'FILE').slice(0,4).toUpperCase()];var canOpen=ext==='pdf'||ext==='txt'||ext==='html';\n  w.innerHTML='<div class=\"fc\"><div class=\"fi\" style=\"background:'+t[0]+'\">'+esc(t[1])+'</div><div class=\"fm\"><b>'+esc(nm||'ملف')+'</b><span>'+esc(fsz(m.size)||'جاهز')+'</span><div class=\"ab\"><button class=\"pr\">تنزيل</button>'+(canOpen?'<button class=\"op\">فتح</button>':'')+'</div></div></div>';\n  w.querySelector('.pr').onclick=function(){hap();dlm(m)};var o=w.querySelector('.op');if(o)o.onclick=function(){opm(m)}}\n if(cap&&m.kind!=='photo'){var c=document.createElement('div');c.className='cap2';c.textContent=cap;w.appendChild(c)}\n el.appendChild(w);scrollEnd(el)}\nfunction mediaList(cid,ms,cap){(ms||[]).forEach(function(m){mediaCard(cid,m,cap)})}\nvar CS={},OPEN=[],CID=null,JOBS=[],PREVRUN={},LOADED={};\ntry{OPEN=JSON.parse(localStorage.getItem('erth_open')||'[]');CID=localStorage.getItem('erth_cid')}catch(e){}\nif(/demo=1/.test(Q)&&/t=3/.test(Q)){OPEN=[{id:'1',title:'خطة التسويق'},{id:'2',title:'إكسل مشروع فيلا'},{id:'3',title:'مراجعة عقد'}];CID='1'}\nfunction saveOpen(){try{localStorage.setItem('erth_open',JSON.stringify(OPEN));localStorage.setItem('erth_cid',CID||'')}catch(e){}}\nfunction cst(id){if(!CS[id]){var el=document.createElement('div');el.className='mc';el.id='mc-'+id;document.getElementById('msgs').appendChild(el);CS[id]={el:el,busy:0,loaded:false,unread:false}}return CS[id]}\nfunction tabOf(id){for(var i=0;i<OPEN.length;i++)if(OPEN[i].id===id)return OPEN[i];return null}\nfunction running(id){return (CS[id]&&CS[id].busy>0)||JOBS.some(function(j){return j.cid===id&&j.st==='run'})}\nfunction strip(){var s=document.getElementById('strip');s.style.display='none';\n var a=tabOf(CID);var ct=document.getElementById('ctitle');ct.textContent=(a&&a.title)||'محادثة جديدة';\n var b=document.getElementById('runb');if(b){var n=OPEN.filter(function(t){return running(t.id)}).length;b.style.display=n?'inline-flex':'none';b.textContent=n+' شغّال'}}\n\nfunction openSheet(){hap();var bg=document.createElement('div');bg.className='sheetbg';bg.onclick=function(e){if(e.target===bg)bg.remove()};\n var sh=document.createElement('div');sh.className='sheet';sh.innerHTML='<h3>محادثاتك</h3><div id=\"shl\"><div class=\"skel\"></div></div>';bg.appendChild(sh);document.body.appendChild(bg);\n api('history').then(function(d){var hs={};(d.items||[]).forEach(function(e){hs[e.id]=e});var rows=OPEN.slice().reverse().map(function(t){return {id:t.id,title:t.title,h:hs[t.id],open:1}});(d.items||[]).forEach(function(e){if(!tabOf(e.id))rows.push({id:e.id,title:e.title,h:e,open:0})});\n  var L=sh.querySelector('#shl');L.innerHTML='';if(!rows.length){L.innerHTML='<div class=\"empty\">مفيش محادثات لسه</div>'}\n  rows.slice(0,25).forEach(function(r){var run=running(r.id),un=CS[r.id]&&CS[r.id].unread;var el=document.createElement('div');el.className='sr'+(r.id===CID?' on':'');\n   el.innerHTML='<div class=\"m\"><b>'+esc(r.title||'محادثة جديدة')+'</b><span>'+esc(pv(r.h&&r.h.last)||'فاضية')+'</span></div><div class=\"st\">'+(run?'<i class=\"dot run\" style=\"display:inline-block\"></i> شغّال':un?'<i class=\"dot ok\" style=\"display:inline-block\"></i> جديد':(r.h?esc(r.h.when):''))+'</div>'+(r.open&&OPEN.length>1?'<button class=\"x\">'+ic('x',16)+'</button>':'');\n   var tm=null;el.onclick=function(){bg.remove();openC(r.id,r.title)};\n   var x=el.querySelector('.x');if(x)x.onclick=function(e){e.stopPropagation();dropTab(r.id);el.remove()};\n   var lp=function(){var f=function(){api('del',{id:r.id}).then(function(){dropTab(r.id);el.remove()})};if(TG&&TG.showConfirm)TG.showConfirm('أحذف المحادثة نهائياً؟ مش هتقدر ترجعها.',function(ok){if(ok)f()});else if(confirm('أحذف نهائياً؟'))f()};\n   el.addEventListener('touchstart',function(){tm=setTimeout(function(){tm=null;hap('heavy');lp()},650)},{passive:true});['touchend','touchmove','touchcancel'].forEach(function(ev){el.addEventListener(ev,function(){if(tm){clearTimeout(tm);tm=null}},{passive:true})});\n   L.appendChild(el)});\n  var tip=document.createElement('div');tip.className='cap2';tip.style.cssText='text-align:center;margin-top:8px';tip.textContent='اضغط مطوّل على محادثة عشان تحذفها';L.appendChild(tip)})}\n\nvar CALL=null;\nvar SIL='data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';\nfunction fmtT(s){var m=Math.floor(s/60),x=s%60;return (m<10?'0':'')+m+':'+(x<10?'0':'')+x}\nfunction cst2(t){if(CALL){CALL.ov.querySelector('.stt').textContent=t}}\nfunction cline(cls,t){if(!CALL)return;var b=CALL.ov.querySelector('.cp2');var d=document.createElement('div');d.className=cls;d.textContent=t;b.appendChild(d);while(b.children.length>4)b.removeChild(b.firstChild);b.scrollTop=b.scrollHeight}\nfunction startCall(){if(CALL)return;if(!CID){newChat().then(startCall);return}hap('medium');var cid=CID;\n var ov=document.createElement('div');ov.className='call';\n ov.innerHTML='<div class=\"av2\" id=\"cav\"><svg viewBox=\"0 0 512 512\" width=\"100%\" height=\"100%\"><defs><linearGradient id=\"mg2\" gradientUnits=\"userSpaceOnUse\" x1=\"140\" y1=\"132\" x2=\"372\" y2=\"380\"><stop offset=\"0\" stop-color=\"#f1d98f\"/><stop offset=\"1\" stop-color=\"#b8903c\"/></linearGradient></defs><g fill=\"url(#mg2)\"><rect x=\"140\" y=\"132\" width=\"232\" height=\"46\" rx=\"10\"/><rect x=\"140\" y=\"233\" width=\"170\" height=\"46\" rx=\"10\"/><rect x=\"140\" y=\"334\" width=\"232\" height=\"46\" rx=\"10\"/><rect x=\"140\" y=\"132\" width=\"46\" height=\"248\" rx=\"10\"/></g></svg></div><h2>إرث</h2><div class=\"stt\">بطلب الميكروفون...</div><div class=\"tm\" id=\"ctm\">00:00</div><canvas id=\"cwv\" width=\"680\" height=\"128\"></canvas><div class=\"cp2\"></div><div class=\"vsel\"><button data-g=\"f\" onclick=\"setG(\\'f\\')\">بنت</button><button data-g=\"m\" onclick=\"setG(\\'m\\')\">ولد</button></div><div class=\"lat\" id=\"clat\"></div><div class=\"btns\"><button class=\"rb\" id=\"cmu\">'+ic('mic',26)+'</button><button class=\"rb end\" id=\"cend\">'+ic('phone',26)+'</button></div>';\n document.body.appendChild(ov);var AC0=window.AudioContext||window.webkitAudioContext;var C=CALL={cid:cid,ov:ov,t0:Date.now(),muted:false,busy:false,speaking:false,ended:false,lv:0,floor:0.008,voiced:0,quiet:0,rec:null,chunks:[],lastSend:0,n:0};\n try{C.ac=new AC0();if(C.ac.resume)C.ac.resume();var ub=C.ac.createBuffer(1,1,22050),us=C.ac.createBufferSource();us.buffer=ub;us.connect(C.ac.destination);us.start(0)}catch(e){}try{C.au=new Audio();C.au.setAttribute('playsinline','');C.au.src=SIL;var up=C.au.play();if(up&&up.catch)up.catch(function(){})}catch(e){}\n ov.querySelector('#cend').onclick=endCall;setG(getG());\n ov.querySelector('#cmu').onclick=function(){C.muted=!C.muted;if(C.stream)C.stream.getAudioTracks().forEach(function(t){t.enabled=!C.muted});this.classList.toggle('on',C.muted);this.innerHTML=ic(C.muted?'micoff':'mic',26);cst2(C.muted?'الميكروفون مكتوم':'بسمعك...')};\n ov.querySelector('#cav').onclick=function(){if(C.speaking){C.gen++;try{speechSynthesis.cancel()}catch(e){}if(C.audio){try{C.audio.pause()}catch(e){}}doneSpeak()}};\n C.tick=setInterval(function(){var s=Math.floor((Date.now()-C.t0)/1000);var e=ov.querySelector('#ctm');if(e)e.textContent=fmtT(s)},500);\n if(DEMO){cst2('بسمعك...');cline('u','ازيك عامل ايه؟');cline('a','تمام الحمد لله، وانت؟ جاهز نشتغل؟');return}\n if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){cst2('الميكروفون مش متاح في الشاشة دي');return}\n navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}}).then(function(st){if(C.ended){st.getTracks().forEach(function(t){t.stop()});return}C.stream=st;\n  if(!C.ac){var AC=window.AudioContext||window.webkitAudioContext;C.ac=new AC()}if(C.ac.resume)C.ac.resume();var src=C.ac.createMediaStreamSource(st);C.an=C.ac.createAnalyser();C.an.fftSize=1024;src.connect(C.an);C.buf=new Float32Array(C.an.fftSize);\n  C.ext='wav';C.pre=[];C.pcm=[];C.cap=false;C.sp=C.ac.createScriptProcessor(2048,1,1);C.sp.onaudioprocess=function(e){var d=new Float32Array(e.inputBuffer.getChannelData(0));if(C.cap)C.pcm.push(d);else{C.pre.push(d);if(C.pre.length>10)C.pre.shift()}};src.connect(C.sp);C.sp.connect(C.ac.destination);\n  cst2('بسمعك... كلّمني');C.vad=setInterval(vad,50);\n }).catch(function(e){cst2('مقدرتش أفتح الميكروفون. اسمح بالوصول من إعدادات تيليجرام وجرب تاني')})}\nfunction newRec(){var C=CALL;if(C){C.cap=false;C.pcm=[]}}\nfunction rms(C){C.an.getFloatTimeDomainData(C.buf);var s=0;for(var i=0;i<C.buf.length;i++)s+=C.buf[i]*C.buf[i];return Math.sqrt(s/C.buf.length)}\nvar WB=[];\nfunction drawWave(C,v){var cv=C.ov.querySelector('#cwv');if(!cv)return;WB.push(v);if(WB.length>48)WB.shift();var g=cv.getContext('2d');g.clearRect(0,0,cv.width,cv.height);for(var i=0;i<WB.length;i++){var hgt=Math.max(6,Math.min(1,WB[i]*9)*cv.height);g.fillStyle=C.speaking?'#f3dc9b':'#d9b45a';g.globalAlpha=.35+.65*(i/WB.length);g.fillRect(cv.width-(WB.length-i)*14,(cv.height-hgt)/2,8,hgt)}g.globalAlpha=1}\nfunction vad(){var C=CALL;if(!C||C.ended||!C.an)return;var v=C.muted?0:rms(C);C.lv=C.lv*.6+Math.min(1,v*9)*.4;C.ov.querySelector('#cav').style.setProperty('--lv',C.lv.toFixed(2));drawWave(C,C.speaking?0.04+Math.random()*0.05:v);\n if(C.speaking&&!C.muted){bargeChk(C,v);return}if(C.busy||C.muted)return;var thr=Math.max(0.014,C.floor*2.6+0.006);\n if(v>thr){C.voiced++;C.quiet=0;if(C.voiced===3){C.pcm=C.pre.slice();C.cap=true;C.inSpeech=true;C.sStart=Date.now();cst2('بسمعك...')}}\n else{if(!C.inSpeech){C.floor=C.floor*.97+v*.03;C.voiced=0}else{C.quiet++;if(C.quiet>=16){var dur=Date.now()-C.sStart;C.inSpeech=false;C.voiced=0;C.quiet=0;if(dur>650)finishUtt();else{newRec()}}}}\n if(C.inSpeech&&Date.now()-C.sStart>15000){C.inSpeech=false;C.voiced=0;C.quiet=0;finishUtt();return}}\nfunction bargeChk(C,v){var now=Date.now();if(!C.sp0){C.sp0=now;C.echo=0;C.bv=0}if(now-C.sp0<1500){C.echo=Math.max(C.echo,v);return}var thr=Math.max(0.04,C.echo*2.5+0.025);if(v>thr)C.bv++;else C.bv=Math.max(0,C.bv-2);if(C.bv>=12){C.bv=0;interrupt()}}\nfunction interrupt(){var C=CALL;if(!C||!C.speaking)return;C.gen++;try{speechSynthesis.cancel()}catch(e){}if(C.au){try{C.au.pause()}catch(e){}}doneSpeak();C.pcm=C.pre.slice();C.cap=true;C.inSpeech=true;C.voiced=3;C.quiet=0;C.sStart=Date.now();cst2('بسمعك...');window.BARGE=(window.BARGE||0)+1}\nfunction wavOf(C,chunks){var n=0;chunks.forEach(function(c){n+=c.length});var sr=C.ac.sampleRate,step=sr/16000,m=Math.floor(n/step);var all=new Float32Array(n),o=0;chunks.forEach(function(c){all.set(c,o);o+=c.length});var buf=new ArrayBuffer(44+m*2),v=new DataView(buf);function w(p,s){for(var i=0;i<s.length;i++)v.setUint8(p+i,s.charCodeAt(i))}w(0,'RIFF');v.setUint32(4,36+m*2,true);w(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,16000,true);v.setUint32(28,32000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);w(36,'data');v.setUint32(40,m*2,true);for(var i=0;i<m;i++){var s=Math.max(-1,Math.min(1,all[Math.floor(i*step)]));v.setInt16(44+i*2,s<0?s*32768:s*32767,true)}return new Blob([buf],{type:'audio/wav'})}\nfunction finishUtt(){var C=CALL;C.busy=true;C.tEnd=performance.now();cst2('بفكر...');var ch=C.pcm;C.cap=false;C.pcm=[];sendUtt(wavOf(C,ch))}\nfunction sendUtt(blob){var C=CALL;window.STG='send'+(C?'':'-noC')+(C&&C.ended?'-ended':'');if(!C||C.ended)return;var q=(Q&&Q.length>1?'&'+Q.slice(1):'');\n fetch('/app/voice?cid='+C.cid+'&ext='+C.ext+q,{method:'POST',headers:Object.assign({'Content-Type':'application/octet-stream'},ah()),body:blob,signal:(window.AbortController?(C.ab=new AbortController()).signal:undefined)}).then(function(r){window.LASTR=r.status+' '+blob.size;return r.json()}).then(function(d){if(!CALL||C.ended)return;var net=performance.now()-C.tEnd;\n  if(!d.text){C.busy=false;cst2('بسمعك... كلّمني');return}\n  C.n++;addB(C.cid,'u',esc(d.text));cline('u',d.text);if(d.reply){addB(C.cid,'a',rich(d.reply));cline('a',d.reply)}\n  C.ov.querySelector('#clat').textContent='الرد وصل بعد '+(net/1000).toFixed(1).replace('.','٫')+' ثانية';window.LAT=window.LAT||[];C.tSp=performance.now();window.LAT.push({net:Math.round(net),stt:d.stt,llm:d.llm});\n  var t=refTitle(C.cid);if(d.reply)speak(d.reply);else{C.busy=false;cst2('بسمعك...')}}).catch(function(e){window.LASTE=String(e);C.busy=false;cst2('الاتصال ضعيف، كمّل كلام')});setTimeout(function(){if(C.busy&&!C.speaking&&C.ab){try{C.ab.abort()}catch(e){}}},20000)}\nfunction doneSpeak(){var C=CALL;if(!C||C.ended||!C.speaking)return;C.speaking=false;C.sp0=0;C.first=0;C.busy=false;C.floor=Math.max(C.floor,0.008);cst2(C.muted?'الميكروفون مكتوم':'بسمعك... كلّمني');newRec()}\nfunction arVoice(){var vs=[];try{vs=speechSynthesis.getVoices()||[]}catch(e){}var ar=vs.filter(function(v){return /^ar/i.test(v.lang)});return ar.find(function(v){return /EG/i.test(v.lang)})||ar[0]||null}\nfunction sentences(t){var p=String(t).replace(/\\s+/g,' ').match(/[^.!؟?\\n]+[.!؟?]*/g)||[t];p=p.reduce(function(a,x){if(x.length>60){var q=x.match(/[^،,]+[،,]?/g)||[x];var cur='';q.forEach(function(y){if(cur&&(cur+y).length>55){a.push(cur);cur=y}else cur+=y});if(cur)a.push(cur)}else a.push(x);return a},[]);var o=[];p.forEach(function(x){x=x.trim();if(!x)return;if(o.length&&(o[o.length-1].length<14))o[o.length-1]+=' '+x;else o.push(x)});return o}\nfunction getG(){try{return localStorage.getItem('erth_voice')||'f'}catch(e){return 'f'}}\nfunction setG(g){try{localStorage.setItem('erth_voice',g)}catch(e){}var b=document.querySelectorAll('.vsel button');b.forEach(function(x){x.classList.toggle('on',x.dataset.g===g)});hap('light');api('voice',{g:g})}\nfunction fetchClip(txt){return fetch('/app/tts'+(Q.length>1?'?'+Q.slice(1):''),{method:'POST',headers:Object.assign({'Content-Type':'application/json'},ah()),body:JSON.stringify({text:txt,g:getG()})}).then(function(r){if(!r.ok)throw 0;return r.blob()}).then(function(b){return URL.createObjectURL(b)})}\nfunction clipFor(txt){return fetch('/app/tts'+(Q.length>1?'?'+Q.slice(1):''),{method:'POST',headers:Object.assign({'Content-Type':'application/json'},ah()),body:JSON.stringify({text:txt,g:getG()})}).then(function(r){if(!r.ok)throw 0;var left=r.headers.get('x-tts-left');return r.blob().then(function(b){return{url:URL.createObjectURL(b),left:left==null?-1:+left,alt:r.headers.get('x-tts-alt')==='1'}})})}\nfunction devSpeak(txt,done){var v=arVoice();if(window.speechSynthesis&&v){try{speechSynthesis.cancel();var u=new SpeechSynthesisUtterance(txt);u.lang=v.lang;u.voice=v;u.onend=done;u.onerror=done;speechSynthesis.speak(u);return true}catch(e){}}return false}\nfunction chunks2(t){var s=sentences(t);if(!s.length)return[];var f=s[0],r=s.slice(1).join(' ').slice(0,400);return r?[f,r]:[f]}\nfunction speak(text){var C=CALL;C.speaking=true;C.sp0=0;var gen=C.gen=(C.gen||0)+1;cst2('بتكلم... اتكلم أو دوس على الدايرة عشان توقفني');var ss=chunks2(text);var cl=ss.map(function(x){var p=clipFor(x);p.catch(function(){});return p});var idx=0;\n function alive(){return CALL&&!C.ended&&C.gen===gen}\n function dev(i){if(!alive())return;var rest=ss.slice(i).join(' ');if(!devSpeak(rest,doneSpeak)){cst2('الصوت مش متاح دلوقتي، الرد مكتوب فوق');setTimeout(doneSpeak,1500)}else cst2('بتكلم... (صوت الجهاز)')}\n function next(){if(!alive())return;if(idx>=ss.length){doneSpeak();return}var i=idx++;cl[i].then(function(c){if(!alive())return;if(!C.first){C.first=1;if(window.LAT&&window.LAT.length)window.LAT[window.LAT.length-1].tts=Math.round(performance.now()-C.tSp)}\n  if(c.alt)C.ov.querySelector('#clat').textContent='الصوت الممتاز خلص النهاردة، بكلمك بصوت تاني';else if(c.left>=0)C.ov.querySelector('#clat').textContent='الصوت الممتاز متاح لـ '+nf(c.left)+' رد النهاردة';\n  var a=C.au||new Audio();C.audio=a;a.onended=next;a.onerror=function(){dev(i)};a.src=c.url;var p=a.play();if(p&&p.catch)p.catch(function(){dev(i)})}).catch(function(){dev(i)})}\n next()}\nvar RA=null;\nfunction readAloud(b){var m=b.parentNode;if(RA&&RA.b===b){RA.stop();return}if(RA)RA.stop();var txt=m.textContent.trim().slice(0,420);if(!txt)return;hap('light');b.innerHTML=ic('stop',14);var st={b:b,a:null,dead:false};RA=st;\n st.stop=function(){st.dead=true;try{if(st.a)st.a.pause()}catch(e){}try{speechSynthesis.cancel()}catch(e){}b.innerHTML=ic('vol',14);if(RA===st)RA=null};\n var fin=function(){if(!st.dead)st.stop()};\n clipFor(txt).then(function(c){if(st.dead)return;var a=new Audio(c.url);st.a=a;a.onended=fin;a.onerror=function(){if(!devSpeak(txt,fin)){toast('الصوت مش متاح دلوقتي');fin()}};a.play().catch(function(){if(!devSpeak(txt,fin)){toast('الصوت مش متاح دلوقتي');fin()}});if(c.left>=0&&c.left<4)toast('الصوت الممتاز فاضل منه '+nf(c.left)+' رد النهاردة')}).catch(function(){if(st.dead)return;if(!devSpeak(txt,fin)){toast('الصوت مش متاح دلوقتي');fin()}})}\nvar DIC=null;\nfunction dictate(){var btn=document.getElementById('micb');if(DIC){stopDict(true);return}\n if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){toast('الميكروفون مش متاح هنا');return}\n navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}}).then(function(st){var AC=window.AudioContext||window.webkitAudioContext;var ac=new AC();var src=ac.createMediaStreamSource(st);var sp=ac.createScriptProcessor(4096,1,1);var D=DIC={st:st,ac:ac,sp:sp,ch:[],t0:Date.now()};sp.onaudioprocess=function(e){D.ch.push(new Float32Array(e.inputBuffer.getChannelData(0)))};src.connect(sp);sp.connect(ac.destination);btn.classList.add('rec');btn.innerHTML=ic('stop',18);var inp=document.getElementById('inp');inp.placeholder='بسجّل... دوس تاني للإرسال';D.tk=setInterval(function(){var s=Math.floor((Date.now()-D.t0)/1000);inp.placeholder='بسجّل '+fmtT(s)+' · دوس تاني للإرسال';if(s>=90)stopDict(true)},500);hap('medium')}).catch(function(){toast('مقدرتش أفتح الميكروفون، اسمح بالوصول من إعدادات تيليجرام')})}\nfunction stopDict(send){var D=DIC;if(!D)return;DIC=null;clearInterval(D.tk);var btn=document.getElementById('micb');btn.classList.remove('rec');btn.innerHTML=ic('mic',18);var inp=document.getElementById('inp');inp.placeholder='اكتب لإرث...';D.st.getTracks().forEach(function(t){t.stop()});var blob=wavOf({ac:D.ac},D.ch);try{D.ac.close()}catch(e){}if(!send||blob.size<3000)return;var cid=CID;inp.placeholder='بكتب اللي قلته...';\n fetch('/app/stt?ext=wav'+(Q.length>1?'&'+Q.slice(1):''),{method:'POST',headers:Object.assign({'Content-Type':'application/octet-stream'},ah()),body:blob}).then(function(r){return r.json()}).then(function(d){inp.placeholder='اكتب لإرث...';if(!d.text){toast('مسمعتش حاجة، جرّب تاني');return}sendText(d.text,cid);var us=cst(cid).el.querySelectorAll('.b.u');var l=us[us.length-1];if(l)l.innerHTML=ic('mic',13)+' '+l.innerHTML}).catch(function(){inp.placeholder='اكتب لإرث...';toast('حصلت مشكلة، جرّب تاني')})}\nfunction endCall(){var C=CALL;if(!C)return;C.ended=true;clearInterval(C.tick);clearInterval(C.vad);try{speechSynthesis.cancel()}catch(e){}try{if(C.audio)C.audio.pause()}catch(e){}try{if(C.rec){C.rec.onstop=null;C.rec.stop()}}catch(e){}if(C.stream)C.stream.getTracks().forEach(function(t){t.stop()});try{C.ac.close()}catch(e){}var s=Math.floor((Date.now()-C.t0)/1000);C.ov.remove();CALL=null;hap('medium');if(C.n)addB(C.cid,'f','📞 مكالمة '+fmtT(s)+' · '+nf(C.n)+' رد')}\nfunction scrollEnd(el){el.scrollTop=el.scrollHeight}\nfunction noEm(s){return String(s==null?'':s).replace(/✅/g,'\\u2713').replace(/❌/g,'\\u2715').replace(/[\\u{1F000}-\\u{1FAFF}\\u2300-\\u23FF\\u2600-\\u2712\\u2717-\\u27BF\\u2B00-\\u2BFF\\uFE0F\\u200D]/gu,'').replace(/ {2,}/g,' ').replace(/^ +| +(?=<|\\n|$)/g,'')}\nfunction addB(cid,cls,html){html=noEm(html);var el=cst(cid).el;var d=document.createElement('div');d.className='b '+cls;d.innerHTML=html;if(cls==='a'&&String(html).replace(/<[^>]+>/g,'').trim().length>1){var sp=document.createElement('span');sp.className='spk';sp.innerHTML=ic('vol',14);sp.onclick=function(){readAloud(sp)};d.appendChild(sp)}el.appendChild(d);scrollEnd(el);return d}\nfunction addChips(cid,kb){var el=cst(cid).el;(kb||[]).forEach(function(row){var d=document.createElement('div');d.className='chips';row.forEach(function(b){var c=document.createElement('button');c.className='chip';c.textContent=b.t;c.onclick=function(){hap();d.remove();cb(cid,b.d)};d.appendChild(c)});el.appendChild(d)});scrollEnd(el)}\nfunction render(cid,out){(out||[]).forEach(function(o){if(o.media){if(o.m)mediaCard(cid,o.m,o.text);else addB(cid,'f','تعذر عرض الملف')}else{addB(cid,'a',rich(o.text));addChips(cid,o.kb)}})}\nfunction typing(cid,on){var el=cst(cid).el;var t=el.querySelector('.typing');if(on&&!t){t=document.createElement('div');t.className='typing';t.innerHTML='<i></i><i></i><i></i>';el.appendChild(t);scrollEnd(el)}if(!on&&t)t.remove()}\nfunction greet(cid){addB(cid,'a','أهلاً، أنا إرث. اكتبلي أي حاجة، أو افتح أداة من الرئيسية.')}\nfunction fillConv(cid,d){var c=cst(cid);c.el.innerHTML='';c.loaded=true;var t=tabOf(cid);if(t&&d.title)t.title=d.title;if(!d.log||!d.log.length)greet(cid);else{var lastU='';d.log.forEach(function(l){if(l.r==='u'&&l.x)lastU=l.x;if(l.x){var bb=addB(cid,l.r==='u'?'u':'a',rich(l.x));if(l.r!=='u'&&l.j&&lastU&&/^(حصل خطأ|❌|حصلت مشكلة)/.test(l.x)){var rb=document.createElement('button');rb.className='chip';rb.textContent='🔁 جرّب تاني';rb.style.cssText='display:block;margin-top:8px';(function(t){rb.onclick=function(){rb.disabled=true;sendText(t,cid)}})(lastU);bb.appendChild(rb)}}if(l.m)mediaList(cid,l.m,'')})};if(c.busy)typing(cid,true);saveOpen();strip()}\nfunction loadConv(cid,force){var c=cst(cid);if(c.loaded&&!force)return Promise.resolve();return api('conv',{id:cid}).then(function(d){if(d.error){dropTab(cid);return}fillConv(cid,d)})}\nfunction dropTab(cid){OPEN=OPEN.filter(function(t){return t.id!==cid});if(CS[cid]){CS[cid].el.remove();delete CS[cid]}if(CID===cid){CID=OPEN.length?OPEN[OPEN.length-1].id:null;if(CID)switchTo(CID);else newChat()}saveOpen();strip()}\nfunction switchTo(cid){CID=cid;cst(cid).unread=false;document.querySelectorAll('.mc').forEach(function(e){e.classList.toggle('on',e.id==='mc-'+cid)});saveOpen();strip();loadConv(cid).then(function(){scrollEnd(cst(cid).el)})}\nfunction initChat(){if(!CID||!tabOf(CID)){if(OPEN.length){CID=OPEN[OPEN.length-1].id}else{newChat();return}}switchTo(CID)}\nfunction newChat(){hap('medium');return api('newconv').then(function(d){if(!d.id)return;OPEN.push({id:d.id,title:''});var c=cst(d.id);c.loaded=true;greet(d.id);switchTo(d.id)})}\nfunction openC(id,title){hap('medium');if(!tabOf(id))OPEN.push({id:id,title:title||''});show('chat');switchTo(id)}\nfunction refTitle(cid){var t=tabOf(cid);if(!t)return;api('conv',{id:cid}).then(function(d){if(d.title&&d.title!==t.title){t.title=d.title;saveOpen();strip()}})}\nfunction sendText(t,cid){cid=cid||CID;if(!t.trim()||!cid)return;hap();var c=cst(cid);addB(cid,'u',esc(t));c.busy++;typing(cid,true);strip();\n api('chat',{cid:cid,text:t}).then(function(d){if(d.error){addB(cid,'f','المحادثة دي مش موجودة، افتح محادثة جديدة');return}render(cid,d.out)}).catch(function(){addB(cid,'f','حصلت مشكلة في الاتصال، جرّب تاني')}).then(function(){c.busy--;if(!c.busy)typing(cid,false);if(cid!==CID)c.unread=true;strip();refTitle(cid);pollJobs()})}\nfunction cb(cid,d){var c=cst(cid);c.busy++;typing(cid,true);strip();api('cb',{cid:cid,d:d}).then(function(r){if(r.newchat){newChat();return}if(r.open){openC(r.open,'');return}render(cid,r.out)}).catch(function(){}).then(function(){c.busy--;if(!c.busy)typing(cid,false);strip();pollJobs()})}\nfunction pickF(el){var f=el.files&&el.files[0];el.value='';if(!f||!CID)return;if(f.size>15*1024*1024){toast('الملف أكبر من 15 ميجا');return}var cid=CID,c=cst(cid),i=document.getElementById('inp'),cap=i.value.trim();i.value='';i.style.height='46px';hap();addB(cid,'u','📎 '+esc(f.name)+(cap?' · '+esc(cap):''));c.busy++;typing(cid,true);strip();\n var q='n='+encodeURIComponent(f.name)+'&m='+encodeURIComponent(f.type||'application/octet-stream');\n fetch('/app/upload?'+q,{method:'POST',headers:Object.assign({'Content-Type':'application/octet-stream'},ah()),body:f}).then(function(r){return r.json()}).then(function(u){if(u.error)throw 0;return api('attach',{cid:cid,bid:u.bid,name:u.name,mime:u.mime,size:u.size,caption:cap})}).then(function(d){if(d.error)throw 0;render(cid,d.out)}).catch(function(){addB(cid,'f','معرفتش أرفع الملف، جرّب تاني')}).then(function(){c.busy--;if(!c.busy)typing(cid,false);strip();pollJobs()})}\nfunction sendT(){var i=document.getElementById('inp');var t=i.value;i.value='';i.style.height='46px';if(/^\\/new\\b/i.test(t.trim())){newChat();return}sendText(t)}\nfunction pollJobs(){if(document.hidden)return;api('jobs').then(function(d){JOBS=d.items||[];JOBS.forEach(function(j){if(j.st!=='run'&&j.cid===CID&&!LOADED[j.jid]&&!PREVRUN[j.jid]){LOADED[j.jid]=1;var c0=CS[j.cid];if(c0&&!c0.busy)loadConv(j.cid,true).then(strip)}if(j.st==='run')PREVRUN[j.jid]=1;else if(PREVRUN[j.jid]){LOADED[j.jid]=1;var c=CS[j.cid];if(c&&!c.busy){delete PREVRUN[j.jid];loadConv(j.cid,true).then(function(){if(j.cid!==CID){c.unread=true;hap('medium')}strip()})}else if(!c)delete PREVRUN[j.jid]}});strip()}).catch(function(){})}\nsetInterval(pollJobs,5000);document.addEventListener('visibilitychange',function(){if(!document.hidden)pollJobs()});\nfunction freshOrNew(prefill,cmd){var c=CID&&CS[CID];var empty=c&&c.el.querySelectorAll('.b.u').length===0;if(CID&&empty&&!running(CID)){return Promise.resolve(CID)}return newChat().then(function(){return CID})}\ndocument.getElementById('inp').addEventListener('input',function(){this.style.height='46px';this.style.height=Math.min(this.scrollHeight,120)+'px'});\ndocument.getElementById('inp').addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendT()}});\nhydrate();loadHome();var PM=/[?&]p=(\\w+)/.exec(Q);if(PM)show(PM[1]);var WM=/[?&]w=(\\w+)/.exec(Q);if(WM){WS=WM[1];wsel()}\nif(/[?&]autocall=1/.test(Q)&&!DEMO){setInterval(function(){var c=CALL;document.title=c?JSON.stringify({s:c.ov.querySelector('.stt').textContent,n:c.n,v:c.voiced,fl:+c.floor.toFixed(4),stg:window.STG,lat:window.LAT,r:window.LASTR,e:window.LASTE,l:c.ov.querySelector('.cp2').textContent}):'nocall'},500)}\nif(/[?&]autocall=1/.test(Q))setTimeout(function(){show('chat');setTimeout(startCall,1500)},1500);\n</script></body></html>\n";
// APP_HTML_END

async function setupProfile(env) {
  const pub = [
    ["start", "ابدأ"], ["help", "إزاي تستخدمني"], ["menu", "القائمة"], ["imagine", "صورة من وصف"], ["edit", "تعديل صورة"],
    ["search", "بحث في النت"], ["pdf", "ملف PDF"], ["excel", "ملف إكسل"], ["word", "ملف وورد"],
    ["site", "موقع على النت"], ["video", "فيديو من صورك"], ["code", "كود وأشغله"], ["mode", "مصري أو فصحى"], ["new", "محادثة جديدة"],
  ].map(([command, description]) => ({ command, description }));
  const desc = "إرث، مساعدك الشخصي بالمصري. بيرد على أسئلتك، يرسم صور، يوصف صورك، يسمع الفويس، يدور في النت، ويجهزلك PDF وإكسل ووورد ومواقع وفيديو وكود. مجاني.";
  const short = "مساعدك الشخصي بالمصري: كلام، صور، ملفات، مواقع وأكتر";
  const out = {};
  for (const lc of [undefined, "ar"]) {
    out["name" + (lc || "")] = (await tg(env, "setMyName", { name: "إرث | ERTH", ...(lc ? { language_code: lc } : {}) })).ok;
    const l = lc ? { language_code: lc } : {};
    out["cmds" + (lc || "")] = (await tg(env, "deleteMyCommands", { ...l })).ok;
    out["desc" + (lc || "")] = (await tg(env, "setMyDescription", { description: desc, ...l })).ok;
    out["short" + (lc || "")] = (await tg(env, "setMyShortDescription", { short_description: short, ...l })).ok;
  }
  const own = pub.concat([["admin", "لوحة المالك"], ["status", "حالة المزودين"], ["probe", "تجربة حية"], ["keys", "المفاتيح"], ["usage", "الاستهلاك"]].map(([command, description]) => ({ command, description })));
  // No native command menu: the "القائمة" button next to the input opened the keyboard. The inline menu (/menu and the 🏠 button) replaces it.
  out.owner = (await tg(env, "deleteMyCommands", { scope: { type: "chat", chat_id: Number(env.OWNER_CHAT_ID || 0) } })).ok;
  out.menu = (await tg(env, "setChatMenuButton", { menu_button: { type: "web_app", text: "إرث", web_app: { url: APP_URL } } })).ok;
  return out;
}

// ----------------------------------------------------------------- monitoring

const WEBHOOK_URL = "https://erth-bot.erth-bot.workers.dev/webhook";

async function healthCheck(env) {
  const problems = [];
  let healed = [];
  // 1. token valid
  try {
    const me = await (await fetch(`${TG}${env.BOT_TOKEN}/getMe`)).json();
    if (!me.ok) problems.push("telegram token invalid: " + (me.description || ""));
  } catch (e) { problems.push("telegram unreachable: " + e.message); }
  // 2. webhook registered (self-heal)
  try {
    let info = await (await fetch(`${TG}${env.BOT_TOKEN}/getWebhookInfo`)).json();
    const r = info.result || {};
    if (info.ok && r.url !== WEBHOOK_URL) {
      const sw = await (await fetch(`${TG}${env.BOT_TOKEN}/setWebhook`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: WEBHOOK_URL, secret_token: env.WEBHOOK_SECRET, allowed_updates: ["message", "callback_query"] }),
      })).json();
      if (sw.ok) healed.push("webhook was missing/changed, re-registered"); else problems.push("webhook missing and re-register failed: " + (sw.description || ""));
    }
    if (r.last_error_message && r.last_error_date && Date.now() / 1000 - r.last_error_date < 900) {
      problems.push("telegram reports delivery error: " + r.last_error_message);
    }
    if ((r.pending_update_count || 0) > 20) problems.push("backlog of pending updates: " + r.pending_update_count);
  } catch (e) { problems.push("webhook check failed: " + e.message); }
  // 3. KV read/write
  try {
    // write at most once an hour (KV free tier = 1,000 writes/day); other runs only read
    let v = await env.BOT_STATE.get("health:ping");
    if (!v) { await env.BOT_STATE.put("health:ping", String(Date.now()), { expirationTtl: 5400 }); v = await env.BOT_STATE.get("health:ping"); }
    if (!v) problems.push("KV write not readable");
  } catch (e) { problems.push("KV unavailable: " + e.message); }
  // 4. an LLM path works (at most one real call, last resort Pollinations counts)
  // hourly, and Cloudflare AI only, so the health check never eats the Gemini free quota
  try {
    if (new Date().getUTCMinutes() < 10) await cfChat(env, [{ role: "user", content: "قول كلمة واحدة: تمام" }]);
  } catch (e) {
    try { await pollChat([{ role: "user", content: "قول كلمة واحدة: تمام" }]); }
    catch (e2) { problems.push("fallback chat models failing: " + e.message); }
  }
  // 5. recent worker handler errors
  try {
    const last = await env.BOT_STATE.get("health:last_error", "json");
    if (last && Date.now() - last.t < 20 * 60 * 1000) problems.push("handler error recently: " + last.msg);
  } catch {}
  return { problems, healed };
}

async function reportProblem(env, problems, healed) {
  // de-dup: only report when the problem set changed or 6 hours passed
  const key = JSON.stringify(problems.concat(healed));
  const prev = await env.BOT_STATE.get("health:last_report", "json");
  if (prev && prev.key === key && Date.now() - prev.t < 6 * 3600 * 1000) return false;
  await env.BOT_STATE.put("health:last_report", JSON.stringify({ key, t: Date.now() }));
  const body = { source: "erth-bot", problems, healed, at: new Date().toISOString() };
  if (env.ALERT_URL) {
    await fetch(env.ALERT_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }
  await env.BOT_STATE.put("health:alert", JSON.stringify(body));
  return true;
}


// ----------------------------------------------------------------- KV write meter
// Counts put/delete calls per UTC day (KV free tier resets 00:00 UTC). Counted in memory,
// flushed to one KV key every 5 writes and by the health cron, so the meter costs ~20% extra writes.
const METER = { day: "", pending: 0 };
function utcDay() { return new Date().toISOString().slice(0, 10); }
async function meterFlush(kv) {
  const day = utcDay();
  if (METER.day !== day) { METER.day = day; METER.pending = 0; }
  if (!METER.pending) return;
  const n = METER.pending; METER.pending = 0;
  const key = "meter:" + day;
  const cur = parseInt((await kv.get(key)) || "0", 10);
  await kv.put(key, String(cur + n + 1), { expirationTtl: 172800 });
}
function meterEnv(env, ctx) {
  const kv = env.BOT_STATE;
  const wrapped = new Proxy(kv, {
    get(t, p) {
      if (p === "put" || p === "delete") {
        return async (...a) => {
          const day = utcDay();
          if (METER.day !== day) { METER.day = day; METER.pending = 0; }
          METER.pending++;
          const out = await t[p](...a);
          if (METER.pending >= 5) { const f = meterFlush(t).catch(() => {}); if (ctx) ctx.waitUntil(f); else await f; }
          return out;
        };
      }
      const v = t[p]; return typeof v === "function" ? v.bind(t) : v;
    },
  });
  return new Proxy(env, { get(t, p) { return p === "BOT_STATE" ? wrapped : t[p]; } });
}
async function kvUsage(env) {
  const raw = parseInt((await env.BOT_STATE.get("meter:" + utcDay())) || "0", 10);
  const writes = raw + (METER.day === utcDay() ? METER.pending : 0);
  return { kv_writes_today: writes, kv_write_limit: 1000, kv_alert_at: 700, kv_alert: writes >= 700, kv_day_utc: utcDay(), kv_note: "counted by the worker, may undercount by a few; resets 00:00 UTC" };
}

// ----------------------------------------------------------------- entry

export default {
  async fetch(request, env0, ctx) {
    const env = meterEnv(env0, ctx);
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok");
    if (url.pathname === "/fake-bridge" && request.method === "POST") {
      const b = await request.json().catch(() => ({}));
      if (!env.BRIDGE_TOKEN || b.t !== env.BRIDGE_TOKEN) return Response.json({ error: "no" });
      if (b.op === "drive") return Response.json({ r: [{ name: "تجربة.xlsx" }] });
      if (b.op === "mail") return Response.json({ r: [{ subject: "test mail", from: "a@b.c" }] });
      return Response.json({ r: "unknown" });
    }
    const sim = /^\/s\/(s[a-z0-9]+)\/i(\d+)\.jpg$/.exec(url.pathname);
    if (sim) {
      const b = await env.BOT_STATE.get(`simg:${sim[1]}:${sim[2]}`, "arrayBuffer");
      if (!b) return new Response("no", { status: 404 });
      const u8 = new Uint8Array(b); const isW = u8[8] === 0x57 && u8[9] === 0x45; return new Response(b, { headers: { "content-type": isW ? "image/webp" : "image/jpeg", "cache-control": "public, max-age=31536000, immutable" } });
    }
    if (url.pathname.startsWith("/s/")) {
      const slug = url.pathname.slice(3).replace(/[^a-z0-9]/gi, "");
      const html = slug ? await env.BOT_STATE.get(`site:${slug}`) : null;
      if (!html) {
        return new Response("<!doctype html><meta charset=utf-8><title>404</title><body style=\"font-family:system-ui;text-align:center;padding:60px\"><h1>الصفحة مش موجودة</h1></body>", {
          status: 404, headers: { "content-type": "text/html; charset=utf-8" },
        });
      }
      return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60" } });
    }
    if (url.pathname === "/manifest.webmanifest") return new Response(JSON.stringify({ name: "إرث", short_name: "إرث", lang: "ar", dir: "rtl", start_url: "/app", scope: "/", display: "standalone", orientation: "portrait", background_color: "#0a0b0f", theme_color: "#0a0b0f", icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" }] }), { headers: { "content-type": "application/manifest+json", "cache-control": "public, max-age=3600" } });
    if (url.pathname === "/icon-192.png" || url.pathname === "/icon-512.png" || url.pathname === "/apple-touch-icon.png") { const b64 = url.pathname === "/icon-512.png" ? ICON512 : url.pathname === "/icon-192.png" ? ICON192 : ICON180; const bin = atob(b64); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return new Response(u8, { headers: { "content-type": "image/png", "cache-control": "public, max-age=604800" } }); }
    if (url.pathname === "/sw.js") return new Response(SW_JS, { headers: { "content-type": "application/javascript", "cache-control": "no-cache", "service-worker-allowed": "/" } });
    if (url.pathname === "/terms") return new Response("<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>شروط الاستخدام (مسودة)</title><style>body{background:#0c0c0c;color:#e8e0cc;font-family:system-ui,sans-serif;max-width:640px;margin:0 auto;padding:22px;line-height:1.9;font-size:15px}h1{color:#c9a54a;font-size:20px}.d{background:#2a2410;border:1px solid #c9a54a;border-radius:10px;padding:8px 12px;font-size:13px}</style></head><body><h1>شروط الاستخدام (مسودة)</h1><div class=\"d\">مسودة أولية للتوضيح، مش استشارة قانونية. لازم تتراجع من محامٍ قبل أي استخدام تجاري.</div><p>إرث مساعد شخصي بالذكاء الاصطناعي. بتستخدمه على مسؤوليتك.</p><ul><li>الردود ممكن تحتوي على أخطاء. راجع أي معلومة مهمة (قانونية، مالية، هندسية، طبية) قبل الاعتماد عليها.</li><li>ممنوع استخدام الخدمة في أي نشاط مخالف للقانون أو لإيذاء الآخرين أو لإنتاج محتوى مسيء.</li><li>فيه حدود يومية على الصور والمواقع والملفات والمهام الذكية لحماية الخدمة.</li><li>الخدمة بتتقدم كما هي من غير ضمان استمرار، وممكن تتغير أو تتوقف.</li><li>أنت المسؤول عن المحتوى اللي بترفعه وعن حقك في استخدامه.</li></ul></body></html>", { headers: { "content-type": "text/html; charset=utf-8" } });
    if (url.pathname === "/privacy") return new Response("<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>سياسة الخصوصية (مسودة)</title><style>body{background:#0c0c0c;color:#e8e0cc;font-family:system-ui,sans-serif;max-width:640px;margin:0 auto;padding:22px;line-height:1.9;font-size:15px}h1{color:#c9a54a;font-size:20px}.d{background:#2a2410;border:1px solid #c9a54a;border-radius:10px;padding:8px 12px;font-size:13px}</style></head><body><h1>سياسة الخصوصية (مسودة)</h1><div class=\"d\">مسودة أولية للتوضيح، مش استشارة قانونية. لازم تتراجع من محامٍ قبل أي استخدام تجاري.</div><p>بنحفظ بس اللي لازم عشان الخدمة تشتغل.</p><ul><li>محادثاتك وذاكرتك بتتخزن مفصولة لكل مستخدم، ومحدش تاني بيشوفها.</li><li>النصوص والملفات بتتبعت لمزودي ذكاء اصطناعي خارجيين عشان يتم الرد. متبعتش بيانات سرية جداً.</li><li>تقدر تشوف ذاكرتك وتمسح أي معلومة أو تمسحها كلها من شاشة «ذاكرتي» أو بأمر /forget all.</li><li>المحادثات بتتحذف بس لما أنت تأكد حذفها.</li><li>مبنبيعش بياناتك ومبنستخدمهاش في إعلانات.</li></ul></body></html>", { headers: { "content-type": "text/html; charset=utf-8" } });
    if (url.pathname === "/app") return new Response(APP_HTML, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    if (url.pathname === "/app/api" && request.method === "POST") return appApi(env, request, url);
    if (url.pathname === "/app/redeem" && request.method === "POST") {
      const b = await request.json().catch(() => ({}));
      const c = String(b.c || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
      const rlk = "rl:" + (request.headers.get("cf-connecting-ip") || "x");
      const rlv = parseInt((await env.BOT_STATE.get(rlk)) || "0", 10);
      if (rlv >= 8) return Response.json({ error: "slow" }, { status: 429 });
      const rec = c.length === 8 ? await env.BOT_STATE.get("code:" + c, "json") : null;
      if (!rec || !rec.tok) { await env.BOT_STATE.put(rlk, String(rlv + 1), { expirationTtl: 600 }); return Response.json({ error: "badcode" }, { status: 400 }); }
      await env.BOT_STATE.delete("code:" + c);
      return Response.json({ ok: true, t: rec.tok });
    }
    if (url.pathname === "/app/voice" && request.method === "POST") {
      const au = await appAuth(env, request, url); const cid = url.searchParams.get("cid") || "";
      if (!au) return Response.json({ error: "auth" }, { status: 401 });
      const meta = cid ? await doj(env, au.id, "/cv/get?id=" + cid) : null;
      if (!meta || !meta.meta) return Response.json({ error: "nocid" }, { status: 400 });
      const ext = /^(webm|ogg|wav|mp4|m4a|mp3)$/.test(url.searchParams.get("ext") || "") ? url.searchParams.get("ext") : "webm";
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.length < 1200 || bytes.length > 4 * 1024 * 1024) return Response.json({ text: "", reply: "" });
      const t0 = Date.now(); let text = "";
      try { text = await transcribe(env, bytes, "ar", ext); } catch (e) { console.log("app stt: " + e.message); }
      const t1 = Date.now();
      if (!text || text.length < 2) return Response.json({ text: "", reply: "", stt: t1 - t0 });
      await memAdd(env, au.id, "u", text, "call");
      const cap = []; const e2 = { ...env, __cap: cap, __app: true, __cid: cid, __capPass: /^send(Document|Photo|Audio|Voice|Video|MediaGroup|Animation)$/ };
      let reply = "";
      await localLock(au.id + ":" + cid, async () => {
        const st = await getState(e2, au.id); await ensureConv(e2, au.id, st);
        reply = CALL_RE.test(text) ? ((await routePlainText(e2, au.id, st, text, { voice: true })) || "") : await callReply(e2, au.id, st, text);
      });
      if (!reply) reply = appOut(cap).filter((o) => o.text).map((o) => o.text).join(" ");
      const g2 = await doj(env, au.id, "/cv/get?id=" + cid);
      if (g2 && g2.meta && !g2.meta.title) await doj(env, au.id, "/cv/title", { id: cid, title: text.replace(/\s+/g, " ").slice(0, 28) });
      return Response.json({ text, reply: String(reply).slice(0, 1500), stt: t1 - t0, llm: Date.now() - t1 });
    }
    if (url.pathname === "/app/stt" && request.method === "POST") {
      const au = await appAuth(env, request, url); if (!au) return Response.json({ error: "auth" }, { status: 401 });
      const ext = /^(webm|ogg|wav|mp4|m4a|mp3)$/.test(url.searchParams.get("ext") || "") ? url.searchParams.get("ext") : "wav";
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.length < 1200 || bytes.length > 8 * 1024 * 1024) return Response.json({ text: "" });
      let text = ""; try { text = await transcribe(env, bytes, "ar", ext); } catch (e) { console.log("app stt2: " + e.message); }
      return Response.json({ text: String(text || "").trim().slice(0, 2000) });
    }
    if (url.pathname === "/app/tts" && request.method === "POST") {
      const au = await appAuth(env, request, url); if (!au) return new Response("no", { status: 401 });
      const b = await request.json().catch(() => ({})); const t = String(b.text || "").slice(0, 2400); if (!t) return new Response("empty", { status: 400 });
      let a = null; try { a = await geminiTts(env, t, b.g); } catch (e) { console.log("tts " + e.message); }
      if (!a) return new Response("nope", { status: 503 });
      const lf = isOwner(env, au.id) ? (await ttsLeft(env)).left : -1;
      return new Response(a.bytes, { headers: { "content-type": a.mime || "audio/wav", "x-tts-left": String(lf), "x-tts-cached": a.cached ? "1" : "0", "x-tts-alt": a.alt ? "1" : "0", "access-control-expose-headers": "x-tts-left,x-tts-cached,x-tts-alt" } });
    }
    if (url.pathname === "/app/upload" && request.method === "POST") {
      const au = await appAuth(env, request, url); if (!au) return new Response("no", { status: 401 });
      const buf = new Uint8Array(await request.arrayBuffer());
      if (!buf.byteLength) return Response.json({ error: "empty" }, { status: 400 });
      if (buf.byteLength > 15 * 1024 * 1024) return Response.json({ error: "big" }, { status: 413 });
      const nm = String(url.searchParams.get("n") || "file").slice(0, 80), mm = String(url.searchParams.get("m") || "application/octet-stream").slice(0, 80);
      const pb = await putBlob(env, au.id, buf, nm, mm, /^image\//.test(mm) ? "photo" : "doc");
      if (!pb) return Response.json({ error: "store" }, { status: 500 });
      return Response.json({ bid: pb.bid, name: nm, mime: mm, size: pb.size });
    }
    if (url.pathname === "/app/file") {
      const au = await appAuth(env, request, url); const fid = url.searchParams.get("fid") || ""; const bid = url.searchParams.get("bid") || "";
      if (!au) return new Response("no", { status: 403 });
      if (bid) {
        if (!/^b[\w]{5,40}$/.test(bid)) return new Response("no", { status: 403 });
        const bv = await env.BOT_STATE.getWithMetadata("blob:" + au.id + ":" + bid, "arrayBuffer");
        if (!bv || !bv.value) return new Response("gone", { status: 404 });
        const md = bv.metadata || {}; const h2 = { "content-type": md.mime || "application/octet-stream", "cache-control": "private, max-age=86400" };
        const nm2 = url.searchParams.get("n"); if (nm2) h2["content-disposition"] = "attachment; filename*=UTF-8''" + encodeURIComponent(nm2.slice(0, 80));
        return new Response(bv.value, { headers: h2 });
      }
      if (!/^[\w-]{10,200}$/.test(fid)) return new Response("no", { status: 403 });
      const gf = await (await fetch(`${TG}${env.BOT_TOKEN}/getFile?file_id=${fid}`)).json().catch(() => ({}));
      if (!gf.ok || !gf.result || !gf.result.file_path) return new Response("gone", { status: 404 });
      const fr = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${gf.result.file_path}`);
      const ext = (gf.result.file_path.split(".").pop() || "").toLowerCase();
      const MT = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", mp4: "video/mp4", wav: "audio/wav", mp3: "audio/mpeg", ogg: "audio/ogg", oga: "audio/ogg", pdf: "application/pdf", txt: "text/plain; charset=utf-8" };
      const h = { "content-type": MT[ext] || fr.headers.get("content-type") || "application/octet-stream", "cache-control": "private, max-age=3600" };
      const nm = url.searchParams.get("n"); if (nm) h["content-disposition"] = "attachment; filename*=UTF-8''" + encodeURIComponent(nm.slice(0, 80));
      return new Response(fr.body, { headers: h });
    }
    if (url.pathname === "/setup/profile" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      return Response.json(await setupProfile(env));
    }
    if (url.pathname === "/qa/upload" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const cid = url.searchParams.get("chat_id"); const bytes = new Uint8Array(await request.arrayBuffer());
      const fd = new FormData(); fd.append("chat_id", cid); fd.append("disable_notification", "true"); fd.append("document", new Blob([bytes]), url.searchParams.get("name") || "qa.csv");
      const j = await fetch(`${TG}${env.BOT_TOKEN}/sendDocument`, { method: "POST", body: fd }).then((r) => r.json());
      const mid = j.result && j.result.message_id;
      if (mid) await fetch(`${TG}${env.BOT_TOKEN}/deleteMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: cid, message_id: mid }) });
      return Response.json({ file_id: j.result && j.result.document && j.result.document.file_id, ok: j.ok });
    }
    if (url.pathname === "/qa/analyze" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const b = await request.json(); const st = await getState(env, b.chat_id);
      await handleAnalyze({ ...env, __qa: true }, b.chat_id, st, { file_id: b.file_id, name: b.name }, b.request); return Response.json({ ok: true });
    }
    if (url.pathname === "/qa/fetch" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const cid = url.searchParams.get("chat_id"), mid = Number(url.searchParams.get("mid"));
      const f = await fetch(`${TG}${env.BOT_TOKEN}/forwardMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: cid, from_chat_id: cid, message_id: mid, disable_notification: true }) }).then((r) => r.json());
      const m = f.result; if (!m) return Response.json(f, { status: 404 });
      await fetch(`${TG}${env.BOT_TOKEN}/deleteMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: cid, message_id: m.message_id }) });
      const fid = (m.document && m.document.file_id) || (m.photo && m.photo[m.photo.length - 1].file_id);
      if (!fid) return Response.json({ text: m.text || null }, { status: 200 });
      const bytes = await tgFileBytes(env, fid);
      return new Response(bytes, { headers: { "Content-Type": "application/octet-stream" } });
    }
    if (url.pathname === "/qa/who" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const cid = url.searchParams.get("chat_id"); const out = [];
      for (let mid = Number(url.searchParams.get("from")); mid <= Number(url.searchParams.get("to")); mid++) {
        const f = await fetch(`${TG}${env.BOT_TOKEN}/forwardMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: cid, from_chat_id: cid, message_id: mid, disable_notification: true }) }).then((r) => r.json());
        if (!f.result) { out.push([mid, "gone"]); continue; }
        const o = f.result.forward_origin || {};
        const bot = !!(o.sender_user && o.sender_user.is_bot);
        await fetch(`${TG}${env.BOT_TOKEN}/deleteMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: cid, message_id: f.result.message_id }) });
        out.push([mid, bot ? "bot" : "user?", (f.result.text || f.result.caption || (f.result.document && f.result.document.file_name) || (f.result.photo && "photo") || "").slice(0, 30)]);
      }
      return Response.json(out);
    }
    if (url.pathname === "/do/cv" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) return Response.json(await chatStub(env, url.searchParams.get("chat_id")).fetch("https://do/cv/index").then((r) => r.json()));
    if (url.pathname === "/qa/jobdone" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const b = await request.json().catch(() => ({})); if (!String(b.chat_id).startsWith("99")) return new Response("fake only", { status: 400 });
      return Response.json(await finishJob(env, String(b.chat_id), b.jid, b.ok !== false, b.items || []));
    }
    if (url.pathname === "/qa/briefoff" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      await chatStub(env, url.searchParams.get("chat_id")).fetch("https://do/brief/set", { method: "POST", body: JSON.stringify({ off: true }) });
      return Response.json({ ok: true });
    }
    if (url.pathname === "/do/brief" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const b = await chatStub(env, url.searchParams.get("chat_id")).fetch("https://do/brief/get").then((r) => r.json());
      return Response.json({ brief: b, next_cairo: b ? new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", dateStyle: "short", timeStyle: "medium" }).format(new Date(b.next)) : null, now_cairo: new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", dateStyle: "short", timeStyle: "medium" }).format(new Date()) });
    }
    if (url.pathname === "/qa/real" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const b = await request.json().catch(() => ({}));
      const cid = b.chat_id;
      const pre = await getState(env, cid); await ensureConv(env, cid, pre);
      const snap = await getState(env, cid);
      const snapJ = JSON.stringify(snap);
      const rec = [];
      if (b.del) { const rs = []; for (const id of b.del) { const r = await fetch(`${TG}${env.BOT_TOKEN}/deleteMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: cid, message_id: id }) }).then((x) => x.json()); rs.push(id + ":" + (r.ok ? "deleted" : r.description)); } return Response.json({ deleted: rs }); }
      const renv = new Proxy(env, { get(t, p) { return p === "__rec" ? rec : p === "__qa" ? true : t[p]; } });
      const out = [];
      try {
        if (b.collect) { const l = await chatStub(env, cid).fetch("https://do/sent/pop").then((x) => x.json()); rec.push(...l); }
        for (const t of b.texts || []) { await handleMessage(renv, { chat: { id: cid }, text: t, ...(b.extra || {}) }); out.push(t.slice(0, 30)); }
        for (const c of b.callbacks || []) { await handleCallback(renv, { id: "x", data: c, message: { chat: { id: cid }, message_id: rec[rec.length - 1] }, from: { id: cid } }); out.push(c); }
      } catch (e) { out.push("ERR " + e.message); }
      if (!b.keepmsgs) for (const id of rec) if (typeof id === "number") await tg(env, "deleteMessage", { chat_id: cid, message_id: id });
      if (!b.keep) await putState(env, cid, JSON.parse(snapJ));
      const remL = await chatStub(env, cid).fetch("https://do/remind/list").then((x) => x.json()).catch(() => null);
      return Response.json({ rem: remL, now: Date.now(), ran: out, ids: b.keepmsgs ? rec : rec.length, kept: !!b.keep });
    }
    if (url.pathname === "/dry/msg" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const b = await request.json().catch(() => ({}));
      const cap = [];
      const denv = new Proxy(env, { get(t, p) { return p === "__cap" ? cap : p === "__nopoll" ? !!b.nopoll : t[p]; } });
      const msg = { chat: { id: b.chat_id }, text: b.text, ...(b.extra || {}) };
      try { if (b.callback) await handleCallback(denv, { id: "x", data: b.callback, message: { chat: { id: b.chat_id } }, from: { id: b.chat_id } }); else await handleMessage(denv, msg); }
      catch (e) { cap.push({ method: "ERROR", body: { text: String(e.message) } }); }
      if (b.cleanup && String(b.chat_id).startsWith("99000")) { await env.BOT_STATE.delete("chat:" + b.chat_id); if (env.CHAT) await chatStub(env, b.chat_id).fetch("https://do/del"); }
      return Response.json(cap.filter((c) => c.method !== "sendChatAction" && c.method !== "answerCallbackQuery").map((c) => ({ m: c.method, text: c.body.text || c.body.caption || c.body.photo, kb: c.body.reply_markup ? c.body.reply_markup.inline_keyboard.map((r) => r.map((x) => x.text).join(" | ")) : undefined })));
    }
    if (url.pathname === "/dry/voice" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const cid = Number(url.searchParams.get("chat_id"));
      const bytes = new Uint8Array(await request.arrayBuffer());
      const cap = [];
      const isPhoto = url.searchParams.get("kind") === "photo";
      const denv = new Proxy(env, { get(t, p) { return p === "__cap" ? cap : (p === "__voice" && !isPhoto) ? bytes : (p === "__photo" && isPhoto) ? bytes : t[p]; } });
      const t0 = Date.now();
      await withChatLock(env, String(cid), async () => {
        try { await handleMessage(denv, isPhoto ? { chat: { id: cid }, photo: [{ file_id: "dry" }], caption: url.searchParams.get("caption") || "" } : { chat: { id: cid }, voice: { file_id: "dry" } }); } catch (e) { cap.push({ method: "ERROR", body: { text: String(e.message) } }); }
      });
      const st = await getState(env, cid);
      const au = cap.find((c) => c.method === "sendAudio" || c.method === "sendPhoto");
      return Response.json({ ms: Date.now() - t0, sent: cap.filter((c) => c.method !== "sendChatAction").map((c) => ({ m: c.method, text: c.body.text || c.body.caption })), audio: au ? au.audio : null, last_user: (st.history || []).filter((m) => m.role === "user").slice(-1)[0]?.content, history_len: (st.history || []).length });
    }
    if (url.pathname === "/job/file" && request.method === "POST") {
      const q = url.searchParams; const exp = q.get("exp"); const jid = q.get("jid"); const cid = q.get("chat_id");
      if (!exp || Date.now() > Number(exp) || !jid || !cid || q.get("tok") !== (await llmToken(env, "job" + jid + exp))) return new Response("forbidden", { status: 403 });
      const bytes = await request.arrayBuffer(); const name = (q.get("n") || "file").slice(0, 80);
      const m = await putBlob(env, cid, bytes, name, q.get("mime") || MIME_EXT[(name.split(".").pop() || "").toLowerCase()] || "application/octet-stream", q.get("kind") || "doc");
      return m ? Response.json({ ok: true, bid: m.bid, size: m.size }) : new Response("fail", { status: 500 });
    }
    if (url.pathname === "/job/file") {
      const chat = url.searchParams.get("chat") || "", bid = url.searchParams.get("bid") || "", exp = url.searchParams.get("exp") || "", tok = url.searchParams.get("tok") || "";
      if (!/^\d+$/.test(chat) || !/^b[\w]{5,40}$/.test(bid) || Date.now() > Number(exp) || tok !== (await llmToken(env, "dl" + chat + bid + exp))) return new Response("forbidden", { status: 403 });
      const bv = await env.BOT_STATE.get("blob:" + chat + ":" + bid, "arrayBuffer");
      if (!bv) return new Response("gone", { status: 404 });
      return new Response(bv, { headers: { "content-type": "application/octet-stream" } });
    }
    if (url.pathname === "/job/done" && request.method === "POST") {
      const b = await request.json().catch(() => ({}));
      if (!b.exp || Date.now() > b.exp || !b.jid || !b.chat_id || b.tok !== (await llmToken(env, "job" + b.jid + b.exp))) return new Response("forbidden", { status: 403 });
      return Response.json(await finishJob(env, String(b.chat_id), b.jid, !!b.ok, Array.isArray(b.items) ? b.items : []));
    }
    if (url.pathname === "/llm/code" && request.method === "POST") {
      const b = await request.json().catch(() => ({}));
      if (!b.exp || Date.now() > b.exp || b.tok !== (await llmToken(env, b.exp)) || !Array.isArray(b.messages) || JSON.stringify(b.messages).length > 30000) return new Response("forbidden", { status: 403 });
      try { return Response.json({ text: await complete(meterEnv(env, ctx), b.messages, { maxTokens: Math.min(6000, Number(b.maxTokens) || 3500), task: "strong" }) }); }
      catch (e) { return Response.json({ error: "busy" }, { status: 503 }); }
    }
    if (url.pathname === "/tts/dbg" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const o = []; for (const g of (url.searchParams.get("v") || "f,m,m,f,m,m").split(",")) { const t0 = Date.now(); try { const b = await edgeTts1(env, url.searchParams.get("t") || "اختبار سريع للصوت", g); o.push([g, b.length, Date.now() - t0]); } catch (e) { o.push([g, e.message, Date.now() - t0]); } }
      return Response.json(o);
    }
    if (url.pathname === "/stt/probe" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const bytes = new Uint8Array(await request.arrayBuffer());
      const t0 = Date.now();
      try { return Response.json({ text: await transcribe(env, bytes, url.searchParams.get("lang") || undefined), ms: Date.now() - t0 }); }
      catch (e) { return Response.json({ error: String(e.message) }, { status: 500 }); }
    }
    if (url.pathname === "/tts/probe" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const b = await request.json().catch(() => ({}));
      const a = await geminiTts(env, String(b.text || ""));
      if (!a) return Response.json({ error: "tts failed" }, { status: 500 });
      return new Response(a.bytes, { headers: { "content-type": a.mime } });
    }
    if (url.pathname === "/llm/try" && request.method === "POST" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const b = await request.json(); const p = POOL.find((x) => x.id === b.id); if (!p || !p.run) return Response.json({ err: "noid" });
      const t0 = Date.now(); try { const out = await p.run(env, [{ role: "system", content: b.system || "" }, { role: "user", content: b.prompt }], b.max || 900); return Response.json({ ms: Date.now() - t0, out }); } catch (e) { return Response.json({ ms: Date.now() - t0, err: String(e.message).slice(0, 120) }); }
    }
    if (url.pathname === "/img/try" && request.method === "POST" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const b = await request.json(); const t0 = Date.now();
      try {
        let bytes;
        if (b.model === "pollinations") { const r = await fetch(`${POLL_IMG}/${encodeURIComponent(b.prompt)}?width=768&height=768&nologo=true&seed=7`); if (!r.ok) throw new Error("poll " + r.status); bytes = new Uint8Array(await r.arrayBuffer()); }
        else if (b.model === "hf") bytes = await hfImageOnce(b.prompt, 512, 512, b.tok ? env.HF_TOKEN : "");
        else if (/klein/.test(b.model)) { const fd = new FormData(); fd.append("prompt", b.prompt); fd.append("width", "768"); fd.append("height", "768"); bytes = await cfImageRun(env, b.model, fd); }
        else bytes = await cfImageRun(env, b.model, { prompt: b.prompt, steps: b.steps || 4 });
        return new Response(bytes, { headers: { "content-type": "image/jpeg", "x-ms": String(Date.now() - t0) } });
      } catch (e) { return Response.json({ err: String(e.message), ms: Date.now() - t0 }, { status: 500 }); }
    }
    if (url.pathname === "/llm/probe" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const msgs = withDate([{ role: "user", content: "قول تمام بس" }]);
      const out = {}; const cfgx = await loadCfg(env);
      for (const p of poolFor(env, cfgx.extra)) {
        if (p.key && !env[p.key]) { out[p.id] = "no key"; continue; }
        const t0 = Date.now(); try { out[p.id] = "ok: " + (await p.run(env, msgs, 30)).slice(0, 40); } catch (e) { out[p.id] = "ERR " + e.message; } out[p.id] += " [" + (Date.now() - t0) + "ms]";
      }
      return Response.json(out);
    }
    if (url.pathname === "/chat/probe" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const st = { mode: "egyptian", summary: "", history: [
        { role: "user", content: "انا عبدالرحمن" },
        { role: "assistant", content: "اهلا يا عبدالرحمن، نورت" },
        { role: "user", content: "اسمي ايه؟" },
      ] };
      try {
        const q = url.searchParams.get("q");
        const reply = q ? await chatReply(env, 0, { mode: "egyptian", summary: "", history: [] }, q) : await complete(env, [{ role: "system", content: systemFor(st) }, ...st.history]);
        return Response.json({ reply: reply.slice(0, 600) });
      } catch (e) {
        return Response.json({ error: String(e.message) }, { status: 500 });
      }
    }
    if (url.pathname === "/site/run" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const t0 = Date.now();
      let body = {};
      try { body = await request.json(); } catch {}
      const prompt = String(body.prompt || "").slice(0, 2000);
      if (!prompt) return Response.json({ error: "prompt required" }, { status: 400 });
      try {
        const html = await generateSite(env, prompt);
        const slug = await saveSite(env, html);
        return Response.json({ url: `${SITE_BASE}/s/${slug}`, bytes: html.length, ms: Date.now() - t0 });
      } catch (e) {
        return Response.json({ error: String(e.message), ms: Date.now() - t0 }, { status: 500 });
      }
    }
    if (url.pathname === "/qa/docjob" && request.method === "POST" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const b = await request.json().catch(() => ({})); const cid0 = String(b.chat_id || "");
      if (!/^99\d{6,}$/.test(cid0) || !["pdf", "xlsx", "docx", "analyze"].includes(b.kind)) return Response.json({ error: "fake chats only" }, { status: 400 });
      const e2 = { ...env, __cap: [], __app: true, __cid: String(b.cid || ""), __forceDispatch: true };
      return Response.json({ dispatched: await dispatchDocJob(e2, cid0, b.kind, String(b.text || "")) });
    }
    if (url.pathname === "/health/run" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      await sweepAcks(env);
      const { problems, healed } = await healthCheck(env);
      if (problems.length || healed.length) await reportProblem(env, problems, healed);
      await meterFlush(env0.BOT_STATE).catch(() => {});
      return Response.json({ problems, healed, ...(await kvUsage(env0)) });
    }
    if (url.pathname !== "/webhook") return new Response("not found", { status: 404 });
    if (request.method !== "POST") return new Response("method", { status: 405 });
    if (request.headers.get("x-telegram-bot-api-secret-token") !== env.WEBHOOK_SECRET) {
      return new Response("forbidden", { status: 403 });
    }
    let update;
    try { update = await request.json(); } catch { return new Response("bad json", { status: 400 }); }
    const lockId = String(update.message?.chat?.id ?? update.callback_query?.message?.chat?.id ?? "x");
    ctx.waitUntil(withChatLock(env, lockId, async () => {
      try {
        if (update.message) await handleMessage(env, update.message);
        else if (update.callback_query) await handleCallback(env, update.callback_query);
      } catch (e) {
        console.log("handler error: " + (e.stack || e.message));
        try {
          const cid = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id;
          if (cid != null) await sendMsg(env, cid, e.busy ? BUSY_TEXT : ERROR_TEXT);
        } catch {}
        try { await env.BOT_STATE.put("health:last_error", JSON.stringify({ t: Date.now(), msg: String(e.message).slice(0, 200) })); } catch {}
      }
    }));
    return new Response("ok");
  },
  async scheduled(event, env0, ctx) {
    const env = meterEnv(env0, ctx);
    await sweepAcks(env);
    const { problems, healed } = await healthCheck(env);
    await meterFlush(env0.BOT_STATE).catch(() => {});
    if (problems.length || healed.length) await reportProblem(env, problems, healed);
  },
};
