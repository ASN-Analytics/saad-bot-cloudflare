# سعد — بوت تيليجرام على Cloudflare Workers

نسخة أسرع من نسخة GitHub Actions: الكرون بيشتغل **كل دقيقة** بدل ٥، فمعدل الرد دقيقة تقريبًا.

نفس المنطق بالظبط: بيقرا الرسايل الجديدة من الشات الخاص (`1810982610`) وجروب الشركة (`-1006064480747`)، يسأل Gemini بصوت «سعد»، يرد في نفس الشات، ويأكد الـupdates اللي رد عليها بس.

## ⚠️ قبل ما تشغّل: اقفل نسخة GitHub Actions

مينفعش الاتنين شغالين على نفس توكن البوت. كل واحد فيهم بيسحب التحديثات من التاني، فالردود هتتلخبط وتضيع.

من ريبو GitHub: تبويب **Actions** → «Saad Bot» → **...** → **Disable workflow**.

## الطريقة الأسهل: من داشبورد Cloudflare (من غير أي CLI)

1. اعمل حساب مجاني على https://dash.cloudflare.com/sign-up
2. **Workers & Pages** → **Create** → **Start with Hello World!** → سمّي الWorker `saad-bot` → **Deploy**.
3. **Edit code** → امسح الكود اللي فيه → الصق كل اللي في `worker.js` → **Deploy**.
4. **Settings** → **Variables and Secrets** → ضيف اتنين، نوعهم **Secret**:
   - `TELEGRAM_BOT_TOKEN` = توكن البوت من @BotFather
   - `GEMINI_API_KEY` = المفتاح المجاني من https://aistudio.google.com/apikey
5. **Settings** → **Triggers** → **Cron Triggers** → **Add Cron Trigger** → اكتب `* * * * *` → Add.
6. استنى دقيقة، وابعت رسالة للبوت. لو عايز تشوف اللي حصل: **Logs** → **Live** (أو Workers Logs).

الكرون بياخد لحد ١٥ دقيقة عشان يتفعّل أول مرة بعد ما تضيفه.

## الطريقة التانية: بـwrangler (لو على كمبيوتر)

```bash
npm install -g wrangler
wrangler login
wrangler deploy
wrangler secret put TELEGRAM_BOT_TOKEN
wrangler secret put GEMINI_API_KEY
```

الملف `wrangler.toml` فيه الكرون جاهز، فالـ`wrangler deploy` لوحده كفاية.

## مفتاح API لـCloudflare — محتاج ولا لأ؟

- **لو هتنشر من الداشبورد (الطريقة الأولى): مش محتاج أي مفتاح.** بتدخل بحسابك وتعمل كل حاجة.
- **لو حد تاني (أو أنا) هننشر بدالك:** محتاج API Token من **My Profile → API Tokens → Create Token** بقالب **Edit Cloudflare Workers** (بيغطي `Workers Scripts: Edit` + `Account Settings: Read`)، وكمان **Account ID** من صفحة الـOverview.
  التوكن ده سر دائم، فمتحطوش في شات — بيتم حفظه في الـvault.

## حدود الخطة المجانية (ديسمبر ٢٠٢٦)

| الحاجة | الحد المجاني | استهلاكنا |
| --- | --- | --- |
| الطلبات | ١٠٠٬٠٠٠ في اليوم | ١٬٤٤٠ (كرون كل دقيقة) |
| CPU لكل تشغيل | ١٠ مللي ثانية | الاستهلاك شبه صفر، الوقت كله مستني رد تيليجرام وGemini |
| عدد الـCron Triggers | ٥ للحساب | ١ |

المصادر: https://developers.cloudflare.com/workers/platform/limits/ و https://developers.cloudflare.com/workers/configuration/cron-triggers/

## الفرق عن نسخة GitHub

| | GitHub Actions | Cloudflare Workers |
| --- | --- | --- |
| سرعة الرد | لحد ٥–١٥ دقيقة | دقيقة تقريبًا |
| التفعيل | `*/5 * * * *` | `* * * * *` |
| بيتوقف لوحده؟ | أيوه بعد ٦٠ يوم من غير نشاط في الريبو | لأ |

## الملفات

- `worker.js` — الكود كله (ES module، `scheduled` + `fetch`).
- `wrangler.toml` — إعداد النشر والكرون.
- `README.md` — ده الملف.

## تعديل شخصية سعد

الشخصية والقواعد في `SYSTEM_PROMPT` جوه `worker.js`. عدّل، واعمل Deploy تاني.

الموديلات في `MODELS`: الأول `gemini-3.8-flash` (مجاني)، ووراه بدائل لو رجع 404/429/503.

## اختبار يدوي (اختياري)

لو ضفت سيكرت اسمه `RUN_KEY` بأي قيمة، تقدر تشغّل البوت مرة على طول من غير ما تستنى الكرون:

```bash
curl -X GET "https://saad-bot.<حسابك>.workers.dev/run" -H "x-run-key: <قيمة RUN_KEY>"
```

بيرجع لك لوج التشغيل كنص. لو `RUN_KEY` مش متظبط، المسار ده بيرفض كل الطلبات.
