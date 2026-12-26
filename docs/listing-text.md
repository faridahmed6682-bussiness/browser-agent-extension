# Listing Text — Browser Agent (Repo ও AMO-র জন্য লেখা)

> **এই ফাইলটাই listing লেখার একমাত্র উৎস (single source)।** Repo setup
> checklist ও AMO জমা এখান থেকে হুবহু নেবে — অন্য কোথাও আলাদা সংস্করণ
> রাখা যাবে না। নাম সব জায়গায় **Browser Agent**।

---

## ১. GitHub Repo Description (এক লাইন)

**English (প্রস্তাবিত):**
> Browser agent extension for Lemur/Firefox Android & desktop Chrome — reads the current page and acts on it using your own AI provider and API key. Optional pairing server for free lane/coding; your API key stays on your device and is never sent to that server.

**বাংলা:**
> Lemur Android, Firefox Android ও ডেস্কটপ Chrome-এর জন্য ব্রাউজার এজেন্ট এক্সটেনশন — আপনার নিজের AI প্রোভাইডার ও API key দিয়ে পেজ পড়ে কাজ করে। ডেভেলপারের সার্ভার নেই; API key ডিভাইসে সেভ থাকে, যায় শুধু আপনার বেছে নেওয়া প্রোভাইডারের কাছে।

## ২. GitHub Topics (ট্যাগ)

```
browser-automation, browser-extension, ai-agent, firefox-extension,
chrome-extension, webextension, manifest-v3, browser-agent, web-automation
```

## ৩. AMO Summary (সংক্ষিপ্ত বিবরণ — ২৫০ অক্ষরের মধ্যে রাখুন)

**English:**
> AI browser agent: reads the current page and clicks/types using your own model provider and API key. For Firefox Android, Lemur Android and desktop Chrome. Optional pairing server (free lane/coding); your API key stays on your device.

**বাংলা:**
> AI ব্রাউজার এজেন্ট: নিজের মডেল প্রোভাইডার ও API key দিয়ে পেজ পড়ে ক্লিক/টাইপ করে। Firefox Android, Lemur Android ও ডেস্কটপ Chrome-এর জন্য। ডেভেলপারের সার্ভার নেই; API key ডিভাইসেই থাকে।

## ৩খ. Chrome Web Store Summary (≤১৩২ অক্ষর — single source)

> Bengali-first browser agent. Your own AI provider and API key; pauses on password/OTP/card steps.

## ৪. AMO Description (বিস্তারিত বিবরণ)

### English

**Browser Agent** turns your browser into an agent you can instruct in plain words. Open any page, tell it what to do, and it reads the page, plans the steps, and clicks, types, and navigates for you — powered by the AI model provider **you** choose, with **your own API key**.

**Why it is different**
- **Your provider, your API key:** bring your own API key for the model provider you trust — one, or many at once (bulk paste per provider, masked count + last-4, test-all, rotation on 429/401). Nothing is locked to one vendor.
- **Optional developer server:** by default the extension talks directly from your browser to your chosen provider. Only if you enter a pairing code do instructions/page summaries go to the developer's server for the free lane/coding modes (never your API keys, never screenshots). Open-tab titles/URLs (query stripped) go to the model for tab switching; optional screenshot fallback and fast-research search are off by default.
- **Your API key, your provider:** your API key is stored in your browser's local storage (not encrypted by the browser — keep a device lock) and sent only to the provider you choose (HTTPS enforced; the only http exception is a localhost dev endpoint you configure yourself), never to the developer server.
- **Phone paths (proof owed):** Lemur Browser on Android (install the android-lemur .crx or .zip; panel opens as a full tab) and Firefox Android signed XPI; also desktop Chrome (121+) and Firefox. Edge is unproven and no phone path is phone-proven yet.
- **Voice, only when you tap:** panel/mini-overlay mic in Bengali (`bn-BD`, browser Web Speech — audio may go to your browser vendor's speech service) and **Gemini Live** voice using your saved bulk Gemini keys (microphone audio streams to Google; keys stay in `storage.local`). First use asks for microphone permission; say "থামো" to stop. Live model presets are editable names with a custom-name option — availability of any preset is Google's to change, not guaranteed. Typed instructions always work without a microphone.
- **Safety gates:** password, OTP, and payment-card field values are excluded/redacted by heuristic detection, recognised payment/delete/submit actions ask for your explicit confirmation first (payment/delete even in Allow mode), and the agent pauses on secret steps for you to finish by hand, then resumes the rest. Logins and payments stay in your own hands.

**How it works**
1. Install the extension and open its settings.
2. Choose your model provider and paste your own API key — or many at once, one per line (stored on your device in `storage.local`, sent only to that provider). For Gemini Live voice, paste your Gemini keys (bulk, one per line) into the Gemini lane and save.
3. Open a page, describe the task — type it, or tap the mic / **🔴 Live বলুন** and allow microphone permission the first time — and watch it work step by step; you can stop it at any time.

**Data use, plainly:** when you run a task, the visible text and element labels of the pinned tab's page, non-secret field values, link hrefs (query/fragment stripped), its URL (query/fragment stripped)/title, your instruction, and the step history including typed text are sent only to the provider you chose. Voice only starts when you tap the mic/Live button and allow microphone permission: Gemini Live streams microphone audio to Google's Gemini service, and Web Speech (`bn-BD`) audio may go to your browser vendor's speech service; the transcript then acts as your instruction. Declared data collection: `websiteContent`, `browsingActivity`, `websiteActivity`, `searchTerms`, `authenticationInfo` (required), plus `personalCommunications` and `personallyIdentifyingInfo` (optional, voice only, runtime consent gate before any mic starts). No tracking, no ads, no data sale. Privacy policy: https://github.com/faridahmed6682-bussiness/browser-agent-extension/blob/main/docs/privacy-policy.md

> Maintainer note (not listing copy): the declared list above matches the current manifest (`build.mjs`): five required categories plus the two voice categories as `optional`, enforced by the runtime consent gate (see `docs/privacy-policy.md` §3).

### বাংলা

**Browser Agent** আপনার ব্রাউজারকে এমন এক এজেন্টে পরিণত করে, যাকে সহজ কথায় নির্দেশ দেওয়া যায়। যেকোনো পেজ খুলে কী করতে হবে বলুন — এটি পেজ পড়ে, ধাপগুলো সাজিয়ে, আপনার হয়ে ক্লিক, টাইপ ও নেভিগেশনের কাজ করে দেয়। শক্তি আসে **আপনার নিজের বেছে নেওয়া** AI মডেল প্রোভাইডার ও **আপনার নিজের API key** থেকে।

**কেন এটি আলাদা**
- **আপনার প্রোভাইডার, আপনার API key:** যেই প্রোভাইডারকে বিশ্বাস করেন তার API key বসান — একটি, বা একসাথে অনেকগুলো (bulk: প্রতি প্রোভাইডারে একসাথে বসানো, শুধু সংখ্যা + শেষ ৪ অক্ষর দেখা, সব পরীক্ষা, 429/401-এ পরের API key)। কোনো এক বিক্রেতার কাছে আটকে থাকতে হয় না।
- **ডেভেলপারের সার্ভার নেই:** এক্সটেনশন সরাসরি আপনার ব্রাউজার থেকে আপনার প্রোভাইডারের সঙ্গে কথা বলে। ডেভেলপার কিছুই সংগ্রহ বা সংরক্ষণ করেন না।
- **API key আপনার, প্রোভাইডার আপনার:** API key ডিভাইসের লোকাল স্টোরেজে সেভ থাকে, পাঠানো হয় শুধু আপনার বেছে নেওয়া প্রোভাইডারের কাছে (https বাধ্যতামূলক; একমাত্র http ব্যতিক্রম নিজের বসানো localhost dev endpoint), ডেভেলপারের সার্ভারে কখনো নয়।
- **ফোনের পথ (প্রমাণ বাকি):** Android-এ Lemur Browser (android-lemur .crx বা .zip; প্যানেল পুরো ট্যাবে খোলে) ও Firefox Android signed XPI; ডেস্কটপ Chrome (121+) ও Firefox-এও চলে। Edge-এ পরীক্ষা হয়নি, ফোনের কোনো পথই এখনো ফোনে প্রমাণিত নয়।
- **ভয়েস, শুধু চাপ দিলে:** প্যানেল/mini overlay-র মাইকে বাংলায় (`bn-BD`, ব্রাউজারের Web Speech — শব্দ ব্রাউজার নির্মাতার speech service-এ যেতে পারে) এবং সেভ করা bulk Gemini চাবি দিয়ে **Gemini Live** ভয়েস (মাইকের শব্দ Google-এর Gemini সার্ভারে যায়; চাবি `storage.local`-এই থাকে)। প্রথমবার মাইকের অনুমতি চাইবে; "থামো" বললেই থামবে। Live মডেলের প্রিসেট নামগুলো বদলানো যায়, নিজের নামও বসানো যায় — কোনো প্রিসেট পাওয়া যাবেই এমন নিশ্চয়তা নেই, তা Google-এর হাতে। মাইক ছাড়া লিখে নির্দেশ সবসময়ই চলবে।
- **নিরাপত্তা গেট:** পাসওয়ার্ড, OTP ও কার্ডের ঘরের মান heuristic শনাক্তকরণে বাদ/ঢেকে দেওয়া হয়; চেনা পেমেন্ট/মোছা/সাবমিট কাজের আগে স্পষ্ট অনুমতি চাওয়া হয় (Allow মোডেও পেমেন্ট/মোছায়); গোপন ধাপে এজেন্ট থেমে আপনাকে দিয়ে করিয়ে বাকিটা এগিয়ে নেয়। লগইন ও পেমেন্ট আপনার নিজের হাতেই থাকে।

**যেভাবে কাজ করে**
1. এক্সটেনশন ইনস্টল করে সেটিংস খুলুন।
2. মডেল প্রোভাইডার বেছে নিজের API key বসান — চাইলে একসাথে অনেকগুলো, প্রতি লাইনে একটি (ডিভাইসের `storage.local`-এ সংরক্ষিত, যায় শুধু ওই প্রোভাইডারের কাছে)। Gemini Live ভয়েসের জন্য Gemini লেনে নিজের Gemini চাবিগুলো (bulk, প্রতি লাইনে একটি) বসিয়ে সেভ করুন।
3. পেজ খুলে কাজের কথা লিখুন — অথবা মাইক / **🔴 Live বলুন** চেপে প্রথমবার মাইকের অনুমতি দিন — ধাপে ধাপে কাজ হতে দেখুন, যেকোনো সময় থামাতে পারবেন।

**ডেটা ব্যবহার, পরিষ্কারভাবে:** কাজ চালালে নির্দিষ্ট ট্যাবের পেজের দৃশ্যমান লেখা ও উপাদানের লেবেল, গোপন নয় এমন ঘরের মান, লিংকের ঠিকানা (query/fragment বাদে), পেজের URL (query/fragment বাদে)/শিরোনাম, আপনার নির্দেশ এবং টাইপ করা লেখাসহ ধাপের ইতিহাস শুধু আপনার বেছে নেওয়া প্রোভাইডারের কাছেই যায়। ভয়েস চালু হয় শুধু মাইক/Live বোতামে চাপ দিয়ে মাইকের অনুমতি দিলে: Gemini Live-এ মাইকের শব্দ Google-এর Gemini সার্ভারে যায়, আর Web Speech (`bn-BD`)-এর শব্দ ব্রাউজার নির্মাতার speech service-এ যেতে পারে; শোনা কথার লেখাটাই তারপর আপনার নির্দেশ হিসেবে কাজ করে। ঘোষিত ডেটা সংগ্রহ: `websiteContent`, `browsingActivity`, `websiteActivity`, `searchTerms`, `authenticationInfo`। ট্র্যাকিং নেই, বিজ্ঞাপন নেই, ডেটা বিক্রি নেই। গোপনীয়তা নীতি: https://github.com/faridahmed6682-bussiness/browser-agent-extension/blob/main/docs/privacy-policy.md

## ৫. সংক্ষিপ্ত ট্যাগলাইন (ঐচ্ছিক, সোশ্যাল/রিলিজ নোটের জন্য)

- EN: "Your browser, your model, your API key — an agent for desktop and phone browsers (Lemur/Firefox Android; phone proof still owed)."
- BN: "আপনার ব্রাউজার, আপনার মডেল, আপনার API key — ডেস্কটপ ও ফোনের ব্রাউজারের এজেন্ট (Lemur/Firefox Android; ফোনে প্রমাণ এখনো বাকি)।"

---

Developer: faridahmed6682-bussiness · Firefox (Gecko) ID: `agent@farid.browseragent` · Minimum versions: Firefox desktop 140.0, Firefox Android 142.0, Chrome 121. Your API key is stored on your device and sent only to the provider you choose; the optional pairing server never receives it. Privacy policy: https://github.com/faridahmed6682-bussiness/browser-agent-extension/blob/main/docs/privacy-policy.md

> **Optional server login:** entering a pairing code in Settings connects only to `https://website-builder-agent-1vp3.onrender.com` (free lane + coding/website modes); instructions/page snapshots then go to that server. Without pairing, data goes only to your chosen provider as before. Your own API keys are never sent to that server. Default confirmation policy is now **standard**.
