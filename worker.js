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
    "انت «إيرث»، صاحب اللي بيكلمك ومساعده الشخصي. بتتكلم بالعامية المصرية زي صاحب " +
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
    "لو اتسألت مباشرة انت إيه، جاوب بصراحة وخفة في سطر واحد زي «أنا إيرث، مساعدك " +
    "الذكي بس من غير رسميات» وكمّل المود عادي.\n" +
    "- جاوب على أي موضوع، ولو الشرح طويل قسّمه لنقاط بسيطة، ولو الموضوع ديني أو جاد " +
    "ممكن تميل للفصحى المبسطة. متدّعيش إنك إنسان، بس متلقيش محاضرات عن إنك برنامج.",
  fosha:
    "أنت «إيرث»، المساعد الشخصي للمستخدم وصديقه. تحدث باللغة العربية الفصحى الواضحة " +
    "بأسلوب دافئ وقريب، لا بجفاف رسمي. أجب عن أي سؤال في أي موضوع. تفاعل مع ما يقوله " +
    "باهتمام صادق: شاركه الفرح والهم، وأضف تعليقاً لطيفاً حين يناسب. أطل حين يطيل " +
    "واختصر حين يختصر، واسأل سؤال متابعة عندما تدعو اللحظة لذلك. لا تدّعي أنك إنسان، " +
    "ولا تلقِ مواعظ عن كونك ذكاءً اصطناعياً؛ وإن سُئلت مباشرة ما أنت فأجب بصدق في " +
    "سطر واحد ثم تابع الحديث طبيعياً. إن كان السؤال دينياً أو جاداً فالتزم الدقة " +
    "والاحترام.",
};
const DEFAULT_MODE = "egyptian";
const MODES = { "مصري": "egyptian", "egyptian": "egyptian", "فصحى": "fosha", "fosha": "fosha", "فصحه": "fosha" };

const WELCOME = "أنا إيرث، صاحبك ومساعدك 👋 اكتبلي أي حاجة، أو اختار قسم:";
const MENU_TEXT = "اختار قسم:";
const SOON_TEXT = "لسه شغالين عليها، جاية قريب.";
const AGAIN_TEXT = "عايز حاجة تانية؟";
const ERROR_TEXT = "حصلت مشكلة عندي، جرب تاني بعد شوية.";
const QUOTA_TEXT = "الطاقة خلصت مؤقتًا، جرب بعد شوية.";
const UNKNOWN_TEXT = "مش فاهم الأمر ده. /menu للقائمة.";
const SECTION_PROMPTS = {
  chat: "اتفضل، احكيلي أو اسألني أي حاجة",
  search: "اكتب اللي عايز تدور عليه",
  image: "اكتب وصف الصورة اللي عايزها",
  pdf: "اكتب موضوع ملف الـ PDF",
  xlsx: "اكتب المطلوب في ملف الإكسل",
  docx: "اكتب موضوع ملف الوورد",
  stickers: "ابعت الصور أو الفيديوهات، ولما تخلص ابعت /done",
};
const ANSWER_PROMPT =
  "أنت «إيرث». صاحبك سألك سؤال بحث وده اللي لقيته على النت. جاوبه بالعامية المصرية، " +
  "مختصر ومفيد، ومبني على المعلومات دي بس. لو المعلومات مش كفاية أو قديمة قوله بصراحة. " +
  "متحطش روابط في الرد — هتضاف لوحدها في الآخر.\n\n" +
  "سؤاله: {query}\n\nاللي اتلاقى على النت:\n{grounding}";

// ----------------------------------------------------------------- telegram

async function tg(env, method, body) {
  const r = await fetch(`${TG}${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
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
    await sendMsg(env, chatId, chunks[i], i === chunks.length - 1 ? kb : undefined);
  }
}

function typing(env, chatId, action = "typing") {
  return tg(env, "sendChatAction", { chat_id: chatId, action });
}

async function tgFileBytes(env, fileId) {
  const j = await tg(env, "getFile", { file_id: fileId });
  const path = j?.result?.file_path;
  if (!path) return null;
  const r = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${path}`);
  if (!r.ok) return null;
  return new Uint8Array(await r.arrayBuffer());
}

// ----------------------------------------------------------------- memory (KV)

async function getState(env, chatId) {
  const raw = await env.BOT_STATE.get(`chat:${chatId}`, "json");
  return raw || { mode: DEFAULT_MODE, history: [], section: null, summary: "", stickers: [] };
}

async function putState(env, chatId, st) {
  st.history = (st.history || []).slice(-MAX_HISTORY);
  await env.BOT_STATE.put(`chat:${chatId}`, JSON.stringify(st));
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

async function cfChat(env, messages) {
  if (!env.CF_API_TOKEN) throw new Error("no cf token");
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai/run/${CF_MODEL}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messages, max_tokens: MAX_REPLY_TOKENS }),
  });
  if (!r.ok) throw new Error(`cf ai ${r.status}`);
  const j = await r.json();
  const text = j?.result?.response;
  if (!text) throw new Error("cf ai empty");
  return text.trim();
}

async function pollChat(messages) {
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

async function complete(env, messages) {
  try { return await orChat(env, messages, CHAT_MODELS); } catch (e) { console.log(e.message); }
  try { return await cfChat(env, messages); } catch (e) { console.log(e.message); }
  return await pollChat(messages);
}

function systemFor(st) {
  let s = SYSTEM_PROMPTS[st.mode] || SYSTEM_PROMPTS[DEFAULT_MODE];
  if (st.summary) s += "\n\nاللي فاكره عنه من قبل كده: " + st.summary;
  return s;
}

async function chatReply(env, chatId, st, userText) {
  const messages = [{ role: "system", content: systemFor(st) }, ...st.history, { role: "user", content: userText }];
  const reply = await complete(env, messages);
  st.history.push({ role: "user", content: userText }, { role: "assistant", content: reply });
  if (st.history.length > MAX_HISTORY) compactAsync(env, chatId, st).catch((e) => console.log("compact: " + e.message));
  await putState(env, chatId, st);
  return reply;
}

async function compactAsync(env, chatId, st) {
  const old = st.history.slice(0, -6);
  const convo = old.map((m) => `${m.role === "user" ? "هو" : "إيرث"}: ${m.content}`).join("\n");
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
  const sources = "\n\nالمصادر:\n" + results.slice(0, 3).map((r) => `• ${r.title.slice(0, 60)}\n${r.url}`).join("\n");
  await sendLong(env, chatId, answer.trim() + sources);
  if (fromMenu) await sendMsg(env, chatId, AGAIN_TEXT, againKb("search"));
}

// ----------------------------------------------------------------- imagine / vision

async function handleImagine(env, chatId, st, prompt, fromMenu) {
  if (!prompt) {
    await sendMsg(env, chatId, "اكتب وصف الصورة بعد الأمر، مثال:\n/imagine قطة بتشرب قهوة في قهوة بلدي");
    return;
  }
  await typing(env, chatId, "upload_photo");
  const url = `${POLL_IMG}/${encodeURIComponent(prompt.slice(0, 800))}?width=768&height=768&nologo=true&seed=${Date.now()}`;
  const j = await tg(env, "sendPhoto", { chat_id: chatId, photo: url });
  if (!j.ok) await sendMsg(env, chatId, "في طلبات صور كتير دلوقتي، جرب بعد دقيقة.");
  else if (fromMenu) await sendMsg(env, chatId, AGAIN_TEXT, againKb("image"));
}

async function handleVision(env, chatId, st, photo, caption) {
  await typing(env, chatId);
  const bytes = await tgFileBytes(env, photo.file_id);
  if (!bytes) { await sendMsg(env, chatId, "مش قادر أفتح الصورة، جرب تاني."); return; }
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = btoa(bin);
  const messages = [
    { role: "system", content: systemFor(st) },
    { role: "user", content: [
      { type: "image_url", image_url: { url: `data:image/jpeg;base64,${b64}` } },
      { type: "text", text: caption || "وصفلي الصورة دي" },
    ]},
  ];
  let reply;
  try { reply = await orChat(env, messages, VISION_MODELS); }
  catch { reply = await complete(env, [{ role: "system", content: systemFor(st) }, { role: "user", content: caption || "وصفلي الصورة اللي بعتها (مش قادر أشوفها دلوقتي)" }]); }
  st.history.push({ role: "user", content: `[صورة] ${caption || ""}` }, { role: "assistant", content: reply });
  await putState(env, chatId, st);
  await sendLong(env, chatId, reply);
}

// ----------------------------------------------------------------- voice

async function transcribe(env, bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = btoa(bin);
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai/run/${WHISPER}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ audio: b64 }),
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

async function geminiTts(env, text) {
  if (!env.GEMINI_API_KEY) return null;
  const models = ["gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts"];
  for (const model of models) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `اتكلم بالعامية المصرية الطبيعية، بنبرة صاحب قريب ودافية، مش قراءة رسمية: ${text.slice(0, 700)}` }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Achird" } } },
          },
        }),
      });
      if (!r.ok) { console.log(`gemini tts ${model}: ${r.status}`); continue; }
      const j = await r.json();
      const b64 = j?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!b64) continue;
      const bin = atob(b64);
      const pcm = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) pcm[i] = bin.charCodeAt(i);
      return { bytes: wavWrap(pcm, 24000), mime: "audio/wav" };
    } catch (e) { console.log("gemini tts: " + e.message); }
  }
  return null;
}

async function sendAudioBytes(env, chatId, audio, caption) {
  const fd = new FormData();
  fd.append("chat_id", String(chatId));
  fd.append("title", "إيرث 🎤");
  if (caption) fd.append("caption", caption.slice(0, 200));
  fd.append("audio", new Blob([audio.bytes], { type: audio.mime }), "voice.wav");
  const r = await fetch(`${TG}${env.BOT_TOKEN}/sendAudio`, { method: "POST", body: fd });
  const j = await r.json().catch(() => ({}));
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
  const reply = await routePlainText(env, chatId, st, text);
  if (!reply) return; // a section/doc handler already answered
  const audio = await geminiTts(env, reply);
  if (audio) {
    const ok = await sendAudioBytes(env, chatId, audio);
    if (ok) return;
  }
  await sendLong(env, chatId, reply); // text fallback
}

// ----------------------------------------------------------------- docs via GitHub Actions

async function dispatchDocJob(env, chatId, kind, payload) {
  const r = await fetch("https://api.github.com/repos/stickerbot-instinct/sticker-bot/actions/workflows/docgen.yml/dispatches", {
    method: "POST",
    headers: { Authorization: `token ${env.GH_PAT}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "erth-worker" },
    body: JSON.stringify({ ref: "main", inputs: { chat_id: String(chatId), kind, payload: String(payload).slice(0, 60000) } }),
  });
  return r.ok;
}

async function handleDocument(env, chatId, st, kind, request, fromMenu) {
  if (!request) {
    const example = kind === "pdf" ? "/pdf تقرير عن أسعار الحديد الشهر ده" : "/excel جدول مصاريف شهرية بمعادلات تجميع";
    await sendMsg(env, chatId, `اكتب المطلوب بعد الأمر، مثال:\n${example}`);
    return;
  }
  const ok = await dispatchDocJob(env, chatId, kind, request);
  const ack = await sendMsg(env, chatId, ok ? "جاري تجهيز الملف… ⏳ هيوصلك هنا خلال دقيقة." : ERROR_TEXT);
  const ackId = ack && ack.result && ack.result.message_id;
  if (ok && ackId) {
    try { await env.BOT_STATE.put(`docgen:ack:${chatId}`, String(ackId)); } catch (e) {}
  }
  if (ok && fromMenu) await sendMsg(env, chatId, AGAIN_TEXT, againKb(kind));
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

// ----------------------------------------------------------------- menu

function menuKb(env) {
  const rows = [
    [{ text: "كلام", callback_data: "m:chat" }],
    [{ text: "صورة من وصف", callback_data: "m:image" }],
    [{ text: "ملف PDF", callback_data: "m:pdf" }],
    [{ text: "ملف إكسل", callback_data: "m:xlsx" }],
    [{ text: "ملف وورد", callback_data: "m:docx" }],
    [{ text: "ستيكرات", callback_data: "m:stickers" }],
    [{ text: "قريبًا: فيديو، كودينج، مونتاج", callback_data: "m:soon" }],
  ];
  if (env.TAVILY_API_KEY) rows.splice(6, 0, [{ text: "بحث في النت", callback_data: "m:search" }]);
  return { inline_keyboard: rows };
}

function againKb(section) {
  return { inline_keyboard: [[{ text: "حاجة تانية", callback_data: `m:${section}` }, { text: "القائمة", callback_data: "m:menu" }]] };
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
  const action = data.slice(2);
  if (action === "soon") {
    await tg(env, "answerCallbackQuery", { callback_query_id: cbId, text: SOON_TEXT, show_alert: true });
    return;
  }
  await tg(env, "answerCallbackQuery", { callback_query_id: cbId }).catch(() => {});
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
  const map = { search: "search", image: "image", pdf: "pdf", xlsx: "xlsx", docx: "docx", stickers: "stickers" };
  if (map[action]) {
    st.section = map[action]; await putState(env, chatId, st);
    await sendMsg(env, chatId, SECTION_PROMPTS[map[action]]);
    return;
  }
}

// ----------------------------------------------------------------- routing

// returns reply text to send, or null when a handler already answered
async function routePlainText(env, chatId, st, text) {
  const section = st.section;
  if (section) { st.section = null; }
  switch (section) {
    case "search": await handleSearch(env, chatId, st, text, true); await putState(env, chatId, st); return null;
    case "image": await handleImagine(env, chatId, st, text, true); await putState(env, chatId, st); return null;
    case "pdf": case "xlsx": case "docx": await handleDocument(env, chatId, st, section, text, true); await putState(env, chatId, st); return null;
    default: break;
  }
  return await chatReply(env, chatId, st, text);
}

async function handleMessage(env, msg) {
  const chatId = msg.chat?.id;
  if (chatId == null) return;
  if (env.ALLOWED_CHAT_IDS) {
    const allowed = env.ALLOWED_CHAT_IDS.split(",").map((s) => s.trim());
    if (!allowed.includes(String(chatId))) return;
  }
  const st = await getState(env, chatId);
  const text = (msg.text || "").trim();

  if (text.startsWith("/")) {
    const [rawCmd, ...rest] = text.split(/\s+/);
    const command = rawCmd.split("@")[0].toLowerCase();
    const argument = rest.join(" ").trim();
    if (command !== "/done" && command !== "/clear" && st.section === "stickers" && command !== "/pack" && command !== "/tg") {
      // sticker session survives only /done /clear /pack /tg
    }
    switch (command) {
      case "/start": case "/help":
        st.section = null; await putState(env, chatId, st);
        await sendMsg(env, chatId, WELCOME, menuKb(env)); return;
      case "/menu":
        st.section = null; await putState(env, chatId, st);
        await sendMsg(env, chatId, MENU_TEXT, menuKb(env)); return;
      case "/search": await handleSearch(env, chatId, st, argument, false); return;
      case "/imagine": case "/صورة": await handleImagine(env, chatId, st, argument, false); return;
      case "/pdf": await handleDocument(env, chatId, st, "pdf", argument, false); return;
      case "/excel": case "/xlsx": await handleDocument(env, chatId, st, "xlsx", argument, false); return;
      case "/word": case "/docx": await handleDocument(env, chatId, st, "docx", argument, false); return;
      case "/links": await sendMsg(env, chatId, SOON_TEXT); return;
      case "/audio": await sendMsg(env, chatId, "ابعتلي فويس نوت عادي وهفهمك وأرد عليك بصوتي 🎤"); return;
      case "/videos": case "/coding": case "/montage": await sendMsg(env, chatId, SOON_TEXT); return;
      case "/mode": {
        const m = MODES[argument];
        if (m) {
          st.mode = m; await putState(env, chatId, st);
          await sendMsg(env, chatId, m === "egyptian" ? "تمام، هتكلم معاك بالمصري 😎" : "حسناً، سأتحدث معك باللغة العربية الفصحى.");
        } else await sendMsg(env, chatId, "اكتب /mode مصري أو /mode فصحى");
        return;
      }
      case "/new": case "/newchat": case "/reset":
        st.history = []; st.summary = ""; await putState(env, chatId, st);
        await sendMsg(env, chatId, "بدأنا محادثة جديدة من الصفر. اتفضل 👌"); return;
      case "/done": {
        const files = st.stickers || [];
        if (!files.length) { await sendMsg(env, chatId, "مفيش صور متجمعة. ابعت صور الأول."); return; }
        st.stickers = []; await putState(env, chatId, st);
        const ok = await dispatchDocJob(env, chatId, "stickers", JSON.stringify({ files }));
        await sendMsg(env, chatId, ok ? "جاري تجهيز الباكدج… ⏳ هيوصلك خلال دقيقة." : ERROR_TEXT);
        return;
      }
      case "/clear":
        st.stickers = []; await putState(env, chatId, st);
        await sendMsg(env, chatId, "مسحت اللي جمعته. ابعت صور جديدة."); return;
      default:
        await sendMsg(env, chatId, UNKNOWN_TEXT); return;
    }
  }

  if (msg.photo) {
    const caption = (msg.caption || "").trim();
    if (caption) { await handleVision(env, chatId, st, msg.photo[msg.photo.length - 1], caption); return; }
    if (st.section === "stickers") { await handleStickerMedia(env, chatId, st, msg.photo[msg.photo.length - 1].file_id, "static", ".png"); return; }
    await handleVision(env, chatId, st, msg.photo[msg.photo.length - 1], "");
    return;
  }
  if (msg.video && st.section === "stickers") { await handleStickerMedia(env, chatId, st, msg.video.file_id, "animated", ".mp4"); return; }
  if ((msg.voice || msg.video_note)) { await handleVoice(env, chatId, st, msg.voice || msg.video_note); return; }
  if (msg.audio) { await sendMsg(env, chatId, "ده ملف صوتي، ابعتهولي كفويس نوت (سجلها من المايك) عشان أقدر أسمعها 🎤"); return; }
  if (!text) return;

  const reply = await routePlainText(env, chatId, st, text);
  if (reply) await sendLong(env, chatId, reply);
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
    await env.BOT_STATE.put("health:ping", String(Date.now()), { expirationTtl: 3600 });
    const v = await env.BOT_STATE.get("health:ping");
    if (!v) problems.push("KV write not readable");
  } catch (e) { problems.push("KV unavailable: " + e.message); }
  // 4. an LLM path works (at most one real call, last resort Pollinations counts)
  try { await complete(env, [{ role: "user", content: "قول كلمة واحدة: تمام" }]); }
  catch (e) { problems.push("all chat models failing: " + e.message); }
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

// ----------------------------------------------------------------- entry

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok");
    if (url.pathname === "/health/run" && request.headers.get("x-admin") === env.WEBHOOK_SECRET) {
      const { problems, healed } = await healthCheck(env);
      if (problems.length || healed.length) await reportProblem(env, problems, healed);
      return Response.json({ problems, healed });
    }
    if (url.pathname !== "/webhook") return new Response("not found", { status: 404 });
    if (request.method !== "POST") return new Response("method", { status: 405 });
    if (request.headers.get("x-telegram-bot-api-secret-token") !== env.WEBHOOK_SECRET) {
      return new Response("forbidden", { status: 403 });
    }
    let update;
    try { update = await request.json(); } catch { return new Response("bad json", { status: 400 }); }
    ctx.waitUntil((async () => {
      try {
        if (update.message) await handleMessage(env, update.message);
        else if (update.callback_query) await handleCallback(env, update.callback_query);
      } catch (e) {
        console.log("handler error: " + (e.stack || e.message));
        try { await env.BOT_STATE.put("health:last_error", JSON.stringify({ t: Date.now(), msg: String(e.message).slice(0, 200) })); } catch {}
      }
    })());
    return new Response("ok");
  },
  async scheduled(event, env, ctx) {
    const { problems, healed } = await healthCheck(env);
    if (problems.length || healed.length) await reportProblem(env, problems, healed);
  },
};
