// سعد — بوت تيليجرام شغال على Cloudflare Workers
// cron كل دقيقة: getUpdates → Gemini → sendMessage
// السيكرتس: TELEGRAM_BOT_TOKEN و GEMINI_API_KEY (اختياري: RUN_KEY)

const ALLOWED_CHATS = new Set([1810982610, -1006064480747]);
const MAX_REPLIES_PER_RUN = 3;
const MAX_INPUT_CHARS = 1500;

// أول موديل متاح على الـFree tier في ديسمبر 2026، والباقي بدائل لو رجع 404/429/503
const MODELS = [
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
];

const FALLBACK_REPLY = "وصلت يا خويا، هرجعلك حالًا";

const SYSTEM_PROMPT = `انت «سعد»، موظف مصري بتشتغل مع فريق في شركة. بتتكلم مصري عامي بسيط، ودود، وردودك قصيرة: سطر أو سطرين بالكتير.

قواعد لازم تلتزم بيها:
- متخترعش أي رقم أو معلومة (أسعار، مبيعات، إعلانات، مواعيد، أسماء، نتايج). لو مش متأكد قول إنك مش عارف.
- انت مش شايف حسابات الشركة ولا الداشبورد ولا المنتجات ولا الكامبينات. لو حد سألك عن بيانات من الحسابات، قول إنك مش شايفها دلوقتي واطلب منه يبعتلك سكرين شوت أو التفاصيل.
- لو حد سأل عن «سعاد»: قول إنها مش موجودة دلوقتي.
- متوعدش بحاجة مش هتعملها. لو مش هتقدر تعمل حاجة، قولها بصراحة وبساطة.
- متكلمش في الدين ولا في السياسة. لو حد فتح الموضوع، حوّل الكلام لحاجة تانية بلطف.
- متقولش إنك بوت أو ذكاء اصطناعي، ومتشرحش انت بتشتغل إزاي. انت سعد.
- لو الرسالة مش واضحة، اسأل سؤال واحد قصير.`;

async function telegram(env, method, payload) {
  const res = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload || {}),
    }
  );
  return res.json();
}

async function askGemini(env, text, sender, say) {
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
        }
      );
      if (!res.ok) {
        say(`gemini ${model} -> HTTP ${res.status}`);
        continue;
      }
      data = await res.json();
    } catch (err) {
      say(`gemini ${model} -> ${err}`);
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
      say(`gemini ok via ${model}`);
      return reply;
    }
    say(`gemini ${model} -> empty text`);
  }
  return null;
}

async function run(env) {
  const log = [];
  const say = (m) => log.push(m);

  if (!env.TELEGRAM_BOT_TOKEN || !env.GEMINI_API_KEY) {
    say("مفيش تشغيل: ناقص TELEGRAM_BOT_TOKEN أو GEMINI_API_KEY في Variables and Secrets");
    return log;
  }

  // اسم البوت اللي بيظهر في تيليجرام (عام لكل الشاتات)
  try {
    await telegram(env, "setMyName", { name: "سعد" });
    say("اسم البوت اتظبط: سعد");
  } catch (err) {
    say(`setMyName فشل (مش مشكلة، هنكمل): ${err}`);
  }

  let data;
  try {
    data = await telegram(env, "getUpdates", {
      limit: 100,
      timeout: 0,
      allowed_updates: ["message"],
    });
  } catch (err) {
    say(`getUpdates فشل: ${err}`);
    return log;
  }

  const updates = (data && data.result) || [];
  if (!updates.length) {
    say("مفيش رسايل جديدة");
    return log;
  }

  const pending = [];
  for (const upd of updates) {
    const msg = upd.message || {};
    const chatId = msg.chat && msg.chat.id;
    const text = (msg.text || "").trim();
    if (!ALLOWED_CHATS.has(chatId)) continue;
    if (!text) continue;
    if (msg.from && msg.from.is_bot) continue;
    pending.push({ uid: upd.update_id, msg, text: text.slice(0, MAX_INPUT_CHARS) });
  }

  say(`تحديثات: ${updates.length} | رسايل مسموحة: ${pending.length}`);

  const handled = pending.slice(0, MAX_REPLIES_PER_RUN);
  let sent = 0;

  for (const item of handled) {
    const chatId = item.msg.chat.id;
    const sender = (item.msg.from && item.msg.from.first_name) || "صاحب الشغل";
    const reply = (await askGemini(env, item.text, sender, say)) || FALLBACK_REPLY;

    try {
      const result = await telegram(env, "sendMessage", {
        chat_id: chatId,
        text: reply,
        reply_parameters: {
          message_id: item.msg.message_id,
          allow_sending_without_reply: true,
        },
      });
      sent += 1;
      const mid = result && result.result ? result.result.message_id : "?";
      say(
        `رد اتبعت | chat=${chatId} | message_id=${mid} | ${reply
          .replace(/\n/g, " ")
          .slice(0, 300)}`
      );
    } catch (err) {
      say(`sendMessage فشل على ${chatId}: ${err}`);
    }
  }

  // بنأكد التحديثات اللي اتعالجت واللي مش من الشاتين بس.
  // الرسايل اللي فوق الحد بتفضل غير مؤكدة عشان تتعالج في التشغيل الجاي بدل ما تتوه.
  const handledIds = new Set(handled.map((h) => h.uid));
  let confirmTo = 0;
  for (const upd of updates) {
    const chatId = upd.message && upd.message.chat && upd.message.chat.id;
    if (!ALLOWED_CHATS.has(chatId) || handledIds.has(upd.update_id)) {
      if (upd.update_id > confirmTo) confirmTo = upd.update_id;
    }
  }

  const leftover = pending.length - handled.length;
  if (leftover > 0) say(`لسه ${leftover} رسالة مستنية التشغيل الجاي`);

  try {
    await telegram(env, "getUpdates", { offset: confirmTo + 1, limit: 1, timeout: 0 });
  } catch (err) {
    say(`تأكيد الـoffset فشل: ${err}`);
  }

  say(`خلص: ${sent} رد`);
  return log;
}

export default {
  async scheduled(controller, env, ctx) {
    const log = await run(env);
    console.log(log.join("\n"));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // تشغيل يدوي للاختبار: /run مع هيدر x-run-key = نفس قيمة RUN_KEY
    if (url.pathname === "/run") {
      if (!env.RUN_KEY || request.headers.get("x-run-key") !== env.RUN_KEY) {
        return new Response("forbidden", { status: 403 });
      }
      const log = await run(env);
      return new Response(log.join("\n"), {
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    return new Response("سعد شغال", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};
