// سعد — بوت تيليجرام على Cloudflare Workers (webhook، رد فوري)
// السيكرتس: TELEGRAM_BOT_TOKEN، GEMINI_API_KEY، WEBHOOK_SECRET (واختياري RUN_KEY)

const ALLOWED_CHATS = new Set([1810982610, -1006064480747]);
const MAX_INPUT_CHARS = 1500;
const FETCH_TIMEOUT_MS = 20000;

// أول موديل متاح على الـFree tier في ديسمبر 2026، والباقي بدائل لو رجع 404/429/503
// (gemini-3.8-flash كتير بيرجع 503 وقت الزحمة، فـ3.6-flash قبله)
const MODELS = [
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
];

const FALLBACK_REPLY = "وصلت يا خويا، هرجعلك حالًا";

const CACHE_LOG = "https://saad-bot.internal/last-run-log";
const CACHE_RECENT = "https://saad-bot.internal/recent-replies";

const SYSTEM_PROMPT = `انت «سعد»، موظف مصري بتشتغل مع فريق في شركة. بتتكلم مصري عامي بسيط، ودود، وردودك قصيرة: سطر أو سطرين بالكتير.

قواعد لازم تلتزم بيها:
- متخترعش أي رقم أو معلومة (أسعار، مبيعات، إعلانات، مواعيد، أسماء، نتايج). لو مش متأكد قول إنك مش عارف.
- انت مش شايف حسابات الشركة ولا الداشبورد ولا المنتجات ولا الكامبينات. لو حد سألك عن بيانات من الحسابات، قول إنك مش شايفها دلوقتي واطلب منه يبعتلك سكرين شوت أو التفاصيل.
- لو حد سأل عن «سعاد»: قول إنها مش موجودة دلوقتي.
- متوعدش بحاجة مش هتعملها. لو مش هتقدر تعمل حاجة، قولها بصراحة وبساطة.
- متكلمش في الدين ولا في السياسة. لو حد فتح الموضوع، حوّل الكلام لحاجة تانية بلطف.
- متقولش إنك بوت أو ذكاء اصطناعي، ومتشرحش انت بتشتغل إزاي. انت سعد.
- لو الرسالة مش واضحة، اسأل سؤال واحد قصير.`;

async function cachePut(url, text) {
  try {
    await caches.default.put(
      new Request(url),
      new Response(text, {
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "max-age=86400",
        },
      })
    );
  } catch (err) {
    console.log("cachePut failed: " + err);
  }
}

async function cacheGet(url) {
  try {
    const hit = await caches.default.match(new Request(url));
    return hit ? await hit.text() : "";
  } catch (err) {
    return "";
  }
}

async function readLog(env) {
  if (env.LOGS) {
    try {
      return (await env.LOGS.get("log")) || "";
    } catch (err) {
      // fall through to cache
    }
  }
  return cacheGet(CACHE_LOG);
}

async function appendLog(env, line) {
  if (env.LOGS) {
    try {
      const old = (await env.LOGS.get("log")) || "";
      await env.LOGS.put("log", (old ? `${old}\n${line}` : line).slice(-4000));
      return;
    } catch (err) {
      // fall through to cache
    }
  }
  const old = await cacheGet(CACHE_LOG);
  await cachePut(CACHE_LOG, old ? `${old}\n${line}` : line);
}

async function getRecent(env) {
  let raw = "";
  try {
    raw = env.LOGS ? (await env.LOGS.get("recent")) || "" : await cacheGet(CACHE_RECENT);
  } catch (err) {
    raw = "";
  }
  try {
    return JSON.parse(raw || "[]");
  } catch (err) {
    return [];
  }
}

async function setRecent(env, list) {
  const text = JSON.stringify(list.slice(-100));
  if (env.LOGS) {
    try {
      await env.LOGS.put("recent", text);
      return;
    } catch (err) {
      // fall through to cache
    }
  }
  await cachePut(CACHE_RECENT, text);
}

async function telegram(env, method, payload) {
  const res = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload || {}),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    }
  );
  return res.json();
}

async function askGemini(env, text, sender) {
  const log = [];
  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [
      { role: "user", parts: [{ text: `الرسالة من ${sender}:\n${text}` }] },
    ],
    generationConfig: { maxOutputTokens: 800 },
  };

  for (const model of MODELS) {
    let data;
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-goog-api-key": env.GEMINI_API_KEY,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        }
      );
      if (!res.ok) {
        log.push(`gemini ${model} -> HTTP ${res.status}`);
        continue;
      }
      data = await res.json();
    } catch (err) {
      log.push(`gemini ${model} -> ${err}`);
      continue;
    }

    const chunks = [];
    for (const cand of data.candidates || []) {
      const parts = (cand.content && cand.content.parts) || [];
      for (const part of parts) {
        const piece = (part.text || "").trim();
        if (piece && !part.thought) chunks.push(piece);
      }
    }
    const reply = chunks.join(" ").trim();
    if (reply) {
      log.push(`gemini ok via ${model}`);
      return { reply, log };
    }
    log.push(`gemini ${model} -> empty text`);
  }
  return { reply: null, log };
}

// بيرد على رسالة واحدة جاية من تيليجرام
async function handleUpdate(env, update) {
  const msg = (update && update.message) || {};
  const chatId = msg.chat && msg.chat.id;
  const text = (msg.text || "").trim();

  if (!ALLOWED_CHATS.has(chatId)) return "متخطى: شات مش مسموح";
  if (!text) return "متخطى: مفيش نص";
  if (msg.from && msg.from.is_bot) return "متخطى: مرسل بوت";

  const key = `${chatId}:${msg.message_id}`;
  const recent = await getRecent(env);
  if (recent.includes(key)) return `متخطى: ردينا عليها قبل كده (${key})`;

  const sender = (msg.from && msg.from.first_name) || "صاحب الشغل";
  const started = Date.now();
  const { reply, log } = await askGemini(env, text.slice(0, MAX_INPUT_CHARS), sender);
  const finalReply = reply || FALLBACK_REPLY;

  let result;
  try {
    result = await telegram(env, "sendMessage", {
      chat_id: chatId,
      text: finalReply,
      reply_parameters: {
        message_id: msg.message_id,
        allow_sending_without_reply: true,
      },
    });
  } catch (err) {
    return `sendMessage فشل على ${chatId}: ${err}`;
  }

  const mid = result && result.result ? result.result.message_id : "?";
  recent.push(key);
  await setRecent(env, recent);

  const secs = ((Date.now() - started) / 1000).toFixed(1);
  const line = `رد اتبعت | chat=${chatId} | message_id=${mid} | ${secs}s | ${log.join(
    " ; "
  )} | ${finalReply.replace(/\n/g, " ").slice(0, 300)}`;
  await appendLog(env, line);
  return line;
}

// تسجيل الـwebhook (idempotent) — بيشتغل من الكرون كأمان لو التيليجرام شاله
async function registerWebhook(env) {
  const url = env.WEBHOOK_URL || "https://saad-bot.asn-saad-bot.workers.dev/webhook";
  return telegram(env, "setWebhook", {
    url,
    secret_token: env.WEBHOOK_SECRET,
    allowed_updates: ["message"],
    drop_pending_updates: false,
  });
}

function authorized(url, request, env) {
  if (!env.RUN_KEY) return false;
  return (
    request.headers.get("x-run-key") === env.RUN_KEY ||
    url.searchParams.get("key") === env.RUN_KEY
  );
}

export default {
  // احتياطي: كل دقيقة يتأكد إن الـwebhook متسجل والاسم مظبوط
  async scheduled(controller, env, ctx) {
    try {
      const res = await registerWebhook(env);
      await appendLog(env, `كرون: setWebhook ${res && res.ok ? "ok" : JSON.stringify(res)}`);
    } catch (err) {
      await appendLog(env, `كرون: setWebhook فشل ${err}`);
    }
    try {
      await telegram(env, "setMyName", { name: "سعد" });
    } catch (err) {
      await appendLog(env, `كرون: setMyName فشل ${err}`);
    }
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // تيليجرام بيبعت التحديثات هنا
    if (url.pathname === "/webhook") {
      if (request.method !== "POST") {
        return new Response("method not allowed", { status: 405 });
      }
      const secret = request.headers.get("x-telegram-bot-api-secret-token");
      if (!env.WEBHOOK_SECRET || secret !== env.WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      let update = null;
      try {
        update = await request.json();
      } catch (err) {
        return new Response("bad json", { status: 400 });
      }
      // نرجّع 200 على طول لتيليجرام، والشغل يكمل في الخلفية
      ctx.waitUntil(
        handleUpdate(env, update).catch((err) =>
          appendLog(env, `handleUpdate فشل: ${err}`)
        )
      );
      return new Response("ok");
    }

    // تسجيل الـwebhook يدوي: /setup?key=RUN_KEY
    if (url.pathname === "/setup") {
      if (!authorized(url, request, env)) {
        return new Response("forbidden", { status: 403 });
      }
      const res = await registerWebhook(env);
      const info = await telegram(env, "getWebhookInfo", {});
      return new Response(
        JSON.stringify({ setWebhook: res, webhookInfo: info }, null, 2),
        { headers: { "content-type": "application/json; charset=utf-8" } }
      );
    }

    // آخر لوج تشغيل: /lastlog?key=RUN_KEY
    if (url.pathname === "/lastlog") {
      if (!authorized(url, request, env)) {
        return new Response("forbidden", { status: 403 });
      }
      const text = (await readLog(env)) || "مفيش لوج محفوظ لسه";
      return new Response(text, {
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    return new Response("سعد شغال", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};
