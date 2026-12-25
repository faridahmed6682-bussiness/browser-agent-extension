# Browser Agent — ব্রাউজার এজেন্ট

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/manifest-V3-green.svg)](#)
[![Platforms](https://img.shields.io/badge/Chrome%20%7C%20Firefox%20%7C%20Lemur%20Android-informational.svg)](#ইনস্টল)
[![Telemetry](https://img.shields.io/badge/telemetry-none-success.svg)](#গোপনীয়তা-ও-নিরাপত্তা)
[![Keys](https://img.shields.io/badge/keys-your%20own%2C%20on%20device-orange.svg)](#চাবি-api-key-বসানো)

বাংলায় নির্দেশ দিন, এজেন্ট আপনার খোলা পেজে ক্লিক / লেখা / স্ক্রল করে কাজটা করবে।
একই কোড থেকে তিনটি বিল্ড হয়: **Chrome** (side panel), **Firefox** (desktop-এ
sidebar, Android-এ পুরো ট্যাব) আর **Android Lemur/Quetta** (প্যানেল পুরো ট্যাবে খোলে — popup নয়,
যাতে গোপন ধাপে পেজে ট্যাপ করলেও প্যানেল বন্ধ না হয়)।
কোনো বিল্ড টুল বা npm প্যাকেজ লাগে না — শুধু vanilla JavaScript।
**কোনো telemetry/analytics নেই**, ডেভেলপারের সার্ভার নেই।

## Features / বৈশিষ্ট্য

- বাংলায় নির্দেশ, ধাপে ধাপে লগ, সবসময় দেখা যায় এমন **থামুন** বোতাম।
- নিজের প্রোভাইডার + নিজের API key (Gemini/Groq/OpenRouter/Custom),
  প্রতি প্রোভাইডারে **একসাথে অনেক চাবি** (bulk), 429/401-এ পরের চাবি,
  তারপর পরের প্রোভাইডার — নিজের চাবি, নিজের কোটা।
- লোকাল কমান্ড (মডেল ছাড়া): খোলো/খুঁজো/স্ক্রল/পেছনে/থামো।
- দেখা যায় এমন কার্সর + নম্বর-ব্যাজ; পাসওয়ার্ড/OTP/কার্ড/CAPTCHA ধাপে থেমে
  নিজে করতে দেয়; পেমেন্ট/মোছা/সাবমিটে নিশ্চিতকরণ কার্ড (গন্তব্যসহ)।
- প্রতি-সাইট Allow/Ask/Block; ডার্ক/লাইট মোড; স্ক্রিন-রিডার লেবেল।

## কী পারে, কী পারে না

পারে:

- পেজের বোতাম, লিংক, ঘর চিনে নম্বর দিয়ে মডেলকে দেখাতে, তারপর ক্লিক/লেখা/স্ক্রল/
  অন্য পেজে যাওয়া/পেছনে যাওয়া করতে।
- Gemini, Groq, OpenRouter বা নিজের OpenAI-compatible লেন ব্যবহার করতে; এক লেন
  ব্যর্থ হলে (429/5xx/401/403, এমনকি 400/404/422 লেন-ত্রুটিতেও) নিজে থেকে পরের
  লেনে যেতে। ভুল JSON দিলেও সেই লেন কিছুক্ষণ বন্ধ রেখে পরের লেন চেষ্টা হয়।
- প্রতি ধাপে লগ দেখাতে, যেকোনো সময় **থামুন** বোতামে থামতে।
- **দেখা যায় এমন মাউস কার্সর**: ক্লিক/লেখার আগে কার্সর মসৃণভাবে (৩০০–৫০০ms)
  লক্ষ্য বোতাম/ঘরের মাঝখানে গিয়ে থামে, চারপাশে রিং দেখায়, ক্লিকে ঢেউ
  (ripple) ওঠে; কার্সরের গায়ে অবস্থা লেখা থাকে — যাচ্ছে… / ক্লিক /
  লিখছে… / অপেক্ষা…। দরকার হলে পেজ মসৃণভাবে স্ক্রল করে লক্ষ্যকে সামনে
  আনে। কাজ শেষে বা **থামুন** চাপলে কার্সর লুকিয়ে যায়। ফোনে
  "reduce motion" চালু থাকলে অ্যানিমেশন ছাড়াই সরাসরি যাবে। কার্সরটা
  পেজের কোনো ক্লিক আটকায় না, আর মডেলের দেখা তালিকাতেও আসে না।
  (Galaxy A07-এর Firefox-এ এই কার্সর এখনো ফোনে পরীক্ষা করা হয়নি —
  ফোনে প্রমাণ বাকি।)

পারে না / করবে না:

- **পাসওয়ার্ড, OTP, কার্ড নম্বর, CAPTCHA** — এই ধাপ এলে এজেন্ট থেমে বলবে
  "এই ধাপটা আপনি নিজে করুন"। আপনি নিজে শেষ করে **আবার শুরু** চাপলে এজেন্ট
  বাকি কাজ এগিয়ে নেবে (একই পেজে আবার থামবে না), কিন্তু গোপন ঘরে এজেন্ট
  তবু কখনো লিখবে না। গোপন মান মডেলের কাছে পাঠানোও হয় না। ফোন/OTP/কার্ডের
  মতো লম্বা সংখ্যা, আর গোপন প্রসঙ্গে ৪–৫ অঙ্কের কোডও, পেজের লেখা থেকে মুছে
  পাঠানো হয়। URL-এর query/fragment (টোকেনসহ) মডেলের কাছে যায় না।
  **সতর্কতা:** এই শনাক্তকরণ heuristic — ঘরের type/autocomplete/name/id/
  placeholder/লেবেল/ফর্ম দেখে চেনে। অস্বাভাবিকভাবে বানানো ঘর চিনতে না-ও
  পারে, তাই ব্যাংকিং/পেমেন্ট পেজে নিজে যাচাই করে চালান।
- পাঠানো / পোস্ট / মোছা / কেনা / অর্ডার / পেমেন্ট / Submit / Confirm /
  Checkout / Purchase / Unsubscribe / Yes / Proceed / নিশ্চিত করুন /
  মুছে ফেলুন / অর্ডার দিন / সাবমিট করুন জাতীয় চেনা বোতামে, submit বোতামে,
  আর ফর্ম Enter দিয়ে সাবমিট হলে — চাপ দেওয়ার আগে নিশ্চিতকরণ কার্ড দেখাবে
  (কোন সাইট, ঠিক কোন বোতাম, কী লেখা যাবে)। ৬০ সেকেন্ডে উত্তর না দিলে
  "না" ধরা হবে। বাতিল করলে একই কাজ আবার প্রস্তাব করবে না। অন্য সাইটে
  (cross-origin), নিজের নেটওয়ার্কের (private/LAN) ঠিকানায়, বা URL-এ
  পাসওয়ার্ডসহ ঠিকানায় যেতেও আগে জিজ্ঞেস করবে; Block করা সাইটে যাবেই না।
  চেনা তালিকার বাইরের বোতামে কার্ড নাও আসতে পারে — heuristic সীমা।
- কোনো iframe-এর ভেতরে ঢুকতে পারে না (`all_frames: false`) — একই সাইটের
  iframe হলেও নয়। iframe শুধু তালিকায় দেখানো হয়, ভেতরের লেখা/বোতাম নয়।
- Firefox-এ Chrome-এর debugger/CDP বা sidePanel নেই; Firefox Android-এ
  sidebar নেই — তাই সেখানে প্যানেল পুরো ট্যাব হিসেবে খোলে। এটাই সঠিক পথ।

সীমা: একবারে সর্বোচ্চ ধাপ সাধারণত **২০** (সেটিংসে ৫–৪০), মোট সময় ৫ মিনিট,
এক পেজে সর্বোচ্চ ১০০টি উপাদান মডেলকে দেখানো হয়। ফ্রি লেনে rate limit আসতে
পারে — তখন পরের লেন চেষ্টা হবে, সব লেন বন্ধ থাকলে থেমে জানাবে।

প্রতি-সাইট অনুমতি (সেটিংসে): **Ask** (সাধারণ — ঝুঁকির কাজে জিজ্ঞেস করবে),
**Allow** (জিজ্ঞেস না করে করবে, তবে **পেমেন্ট/মোছার কাজে তবু জিজ্ঞেস করবে**
আর গোপন ধাপে থামবে),
**Block** (ওই সাইটে এজেন্ট চলবেই না, ওই সাইটে navigate করেও যাবে না)।

কোন ট্যাবে কাজ হবে তা শুরুতেই প্যানেলে দেখানো হয় (সাইট + পেজের শিরোনাম):
যে পেজে থাকা অবস্থায় এক্সটেনশনের আইকনে চাপ দিয়েছেন সেই ট্যাবটাই পুরো
কাজের জন্য নির্দিষ্ট (pinned) থাকে। নিশ্চিত না হলে শুরুতে জিজ্ঞেস করা হবে।
Snapshot-এর উপাদানগুলোর গায়ে ছোট নম্বর-ব্যাজও দেখা যায় (মডেল যে নম্বর
দেখে, আপনিও সেই নম্বর দেখেন); স্ক্রল/কাজ শুরু হলে ব্যাজ লুকিয়ে যায়।

## চাবি (API key) বসানো

1. এক্সটেনশনের প্যানেল খুলুন → **সেটিংস** খুলুন।
2. লেন বেছে নিন (Gemini / Groq / OpenRouter প্রিসেট বসানো আছে, চাইলে বদলাতে
   পারবেন; Custom লেনে নিজের Base URL + মডেল বসান)।
3. **API চাবি** ঘরে চাবি বসান → **সেভ করুন**।

**একসাথে অনেক চাবি (bulk) বসানোর ট্যাপ-ধাপ:** প্যানেল খুলুন → **সেটিংস** →
প্রোভাইডারের (Gemini/OpenRouter/Groq/Custom) **API চাবি** ঘরে নিজের চাবিগুলো
বসান (প্রতি লাইনে একটি, বা কমা/স্পেস দিয়ে আলাদা) → **সেভ করুন** →
**সব চাবি পরীক্ষা করুন** চাপুন (প্রতিটি চাবির পাশে শুধু শেষ ৪ অক্ষরসহ
ঠিক/ব্যর্থ দেখাবে)। চাবি মুছতে ওই প্রোভাইডারের **চাবি মুছুন** চাপুন।
সেভ করা চাবি আবার দেখানো হয় না — শুধু সংখ্যা আর শেষ ৪ অক্ষর।

চাবি এই ব্রাউজারের `storage.local`-এ সেভ থাকে; পাঠানো হয় শুধু আপনার বেছে নেওয়া প্রোভাইডারের কাছে (Authorization header-এ), ডেভেলপারের কোনো সার্ভারে কখনো নয়।
লগে কখনো দেখানো হয় না। **চ্যাটে বা অন্য কোথাও চাবি পাঠাবেন না।** মডেল কল
শুধু প্যানেল পেজ থেকে হয়, content script থেকে কখনো নয়। প্রিসেট বা Base URL
বদলে অন্য প্রোভাইডারে গেলে আগের চাবি নিজে থেকে মুছে যায়, যাতে এক
প্রোভাইডারের চাবি ভুলে অন্যের কাছে না যায়।

### চাবি কোথায় পাবেন (ফ্রি অ্যাকাউন্ট)

| প্রিসেট | চাবি পাওয়ার জায়গা | Base URL (API-র মূল ঠিকানা) |
|---|---|---|
| Gemini | Google AI Studio (aistudio.google.com) → Get API key | `https://generativelanguage.googleapis.com/v1beta/openai` |
| Groq | console.groq.com → API Keys | `https://api.groq.com/openai/v1` |
| OpenRouter | openrouter.ai → Keys | `https://openrouter.ai/api/v1` |
| Custom | নিজের OpenAI-compatible সার্ভার | নিজে বসান |

ফ্রি সীমা (rate limit / কোটা) প্রোভাইডারভেদে বদলায় এবং সময়ে সময়ে
পরিবর্তন হয় — নিজের অ্যাকাউন্টের ড্যাশবোর্ডে দেখে নিন; সীমা শেষ হলে
এজেন্ট পরের লেন চেষ্টা করবে। Base URL হলো **API-র মূল ঠিকানা** — শেষে
`/chat/completions` এজেন্ট নিজে যোগ করে, আপনি যোগ করবেন না। Base URL
**https:// হতেই হবে** (শুধু নিজের কম্পিউটারের `localhost`-এ পরীক্ষার জন্য
http চলবে); http ঠিকানায় চাবি পাঠানো হবে না।

## গোপনীয়তা ও নিরাপত্তা

- কোনো telemetry, analytics, বিজ্ঞাপন SDK নেই; ডেভেলপারের সার্ভার নেই।
- পেজের লেখা/লেবেল যায় শুধু আপনার বেছে নেওয়া প্রোভাইডারের কাছে, কাজ
  চালালেই। বিস্তারিত: [privacy policy](docs/privacy-policy.md)।
- **Submit সতর্কতা:** Enter দিয়ে সাবমিট হলে (JS chat/message ঘরসহ,
  search ছাড়া) নিশ্চিতকরণ কার্ড আসবে; তবে কিছু সাইটের নিজস্ব JS submit
  handler Enter/requestSubmit কোনোটাতেই সাড়া নাও দিতে পারে — পেজ দেখে
  যাচাই করুন। চেনা তালিকার বাইরের বোতামে কার্ড নাও আসতে পারে
  (heuristic সীমা)।

## গতি (লক্ষ্য, গ্যারান্টি নয়)

লক্ষ্য (target — মাপা ফল নয়): লোকাল কমান্ড **০.২–০.৫ সেকেন্ড**,
মডেল ধাপ **০.৭–১.৮ সেকেন্ড**। আসল সময় প্রোভাইডার, নেটওয়ার্ক, পেজ ও
ফোনের ওপর নির্ভর করে; কোনো গ্যারান্টি নেই — লগের p50/p95-ই আসল হিসাব। প্রতি ধাপে সময়ের হিসাব (ms) ও শেষে p50/p95 লগে
দেখায়। Batch action ও hedged request v1-এ নেই (কারণ নিচে); vision-ও
পরে — DOM-এ কিছু না পেলে এজেন্ট ask দেবে।

## ইনস্টল

### Android — Lemur Browser (প্রথম পছন্দ, ফোনে প্রমাণ বাকি)

1. Play Store থেকে **Lemur Browser** ইনস্টল করুন।
2. Release থেকে `browser-agent-extension-android-lemur-v1.0.<run>.crx`
   (packed .crx) অথবা একই নামের `.zip` Downloads-এ নামান (unzip নয়)।
3. Lemur → **▦ Extensions** → **Developer mode ON** → **+** →
   **from .crx** (বা zip হলে **from .zip**) → ফাইল বেছে **Add**।
   Site access চাইলে **On all sites**।
4. আগে কাজের পেজ খুলুন, তারপর Extensions থেকে Browser Agent খুলুন —
   প্যানেল **পুরো ট্যাবে** খুলবে (popup নয়), তাই পাসওয়ার্ড/OTP ধাপে
   পেজের ট্যাবে গিয়ে নিজে করে প্যানেল ট্যাবে ফিরে **আবার শুরু** চাপা
   যাবে। সেটিংসে প্রোভাইডারের ঘরে একসাথে অনেক API চাবি (bulk — প্রতি
   লাইনে একটি) বসিয়ে **সেভ করুন** → **সব চাবি পরীক্ষা করুন**।

**.crx নিয়ে সতর্কতা:** প্রতিটি রিলিজের .crx নতুন (ephemeral) চাবি দিয়ে
CI-তে সাইন হয়, তাই প্রতিবার extension ID বদলে যায় — auto-update বা
আগের সেটিংস/চাবি বয়ে আসার গ্যারান্টি নেই; নতুন .crx বসানোর আগে পুরনো
Browser Agent সরিয়ে নিন। .zip পথেও একই সীমা। **Kiwi Browser-এ এই
.crx বসাবেন না** — Kiwi জানুয়ারি ২০২৫-এ archived, পুরনো Chromium,
নিরাপত্তা ঝুঁকি।

Quetta Browser-এ একই .crx/.zip fallback হিসেবে চলার কথা। **Kiwi Browser
ব্যবহার করবেন না** — জানুয়ারি ২০২৫-এ archived, পুরনো Chromium।
Firefox Android signed XPI পথ পাশাপাশি আছে (নিচে)। সব ফোন পথেই
**phone proof owed** — ফোনে পরীক্ষা এখনো বাকি।

### Desktop Chrome-এ ইনস্টল (load unpacked)

দুটি পথ — যেকোনো একটি:

- **Release zip থেকে:** Release থেকে
  `browser-agent-extension-chrome-v1.0.<run>.zip` নামান, unzip করুন
  (ভেতরে `manifest.json` থাকবে), তারপর সেই খোলা ফোল্ডারটি Load unpacked
  করুন। zip ফাইলটা সরাসরি Load unpacked করা যায় না।
- **সোর্স থেকে:** `node build.mjs` চালান, তারপর `dist/chrome` ফোল্ডারটি
  Load unpacked করুন।

তারপর: Chrome-এ `chrome://extensions` খুলুন → উপরে ডানে **Developer
mode** চালু করুন → **Load unpacked** → ফোল্ডার বেছে নিন → টুলবারে
এক্সটেনশনের আইকনে চাপ দিলে side panel খুলবে। **Chrome 121 বা তার বেশি**
লাগবে (`minimum_chrome_version: 121`)। Microsoft Edge-এ একই পদ্ধতি চলার
কথা, কিন্তু **Edge-এ এখনো পরীক্ষা করা হয়নি (unproven)**।

মনে রাখুন: load unpacked শুধু নিজের পরীক্ষার জন্য; Chrome Web Store-এ না
দিলে অন্যের Chrome-এ স্থায়ীভাবে বসানো যাবে না।

## Firefox Android-এ ইনস্টল — আসল অবস্থা

Firefox Android-এ স্থায়ী ইনস্টলের জন্য **AMO (addons.mozilla.org) থেকে
signed XPI** লাগবেই। unsigned ফাইল স্থায়ীভাবে বসবে না। পথ:

1. AMO-তে developer account খুলে এক্সটেনশন **unlisted** (self-distribution)
   হিসেবে জমা দিন — দোকানে তালিকাভুক্ত হবে না, শুধু সাইন হয়ে ফিরবে।
2. প্রতিটি signed বিল্ডে **version বাড়াতে হবে** (একই version আবার সাইন
   হবে না)। manifest-এ `gecko_android` আর data collection
   (`websiteContent`, `browsingActivity`, `websiteActivity`,
   `searchTerms`, `authenticationInfo`) ঘোষণা করা আছে — এজেন্ট পেজের
   লেখা, আপনার নির্দেশ/খোঁজা শব্দ আর ধাপের ইতিহাস মডেলের কাছে পাঠায়
   বলেই এটা "none" নয়। Release-এর
   `browser-agent-extension-firefox-unsigned-v1.0.<run>.zip` হলো
   **unsigned** AMO-জমার প্যাকেজ — সরাসরি ইনস্টল হবে না।
3. signed `.xpi` GitHub Release-এ রাখুন, ফোনে সেটা ডাউনলোড করুন।
4. ফোনে Firefox খুলুন → **⋮ → Settings → About Firefox** → Firefox লোগোতে
   **৫ বার** চাপ দিন (debug মেনু চালু হবে)।
5. **Settings → Install Extension from File** → ডাউনলোড করা `.xpi` বেছে নিন
   → **Add**।
6. ব্যবহার: আগে যে পেজে কাজ করাবেন সেই পেজটা খুলুন, তারপর **⋮ →
   Add-ons → Browser Agent** — প্যানেল পুরো ট্যাব হিসেবে খুলবে (Android-এ
   sidebar নেই)। প্যানেলের উপরে কাজের ট্যাবের সাইট ও শিরোনাম দেখানো হবে,
   সেই ট্যাবেই পুরো কাজ হবে। **Firefox Android-এ এই প্যানেল এখনো ফোনে
   পরীক্ষা করা হয়নি (not phone-proven)** — Galaxy A07-তে প্রমাণ বাকি।

Desktop Firefox-এ পরীক্ষার জন্য `about:debugging` → **Load Temporary
Add-on** → `dist/firefox/manifest.json` — তবে এটা temporary, ব্রাউজার বন্ধ
করলে চলে যাবে। স্থায়ী ইনস্টলে signed XPI-ই লাগবে।

## ডেভেলপমেন্ট

```sh
node --test 'tests/*.test.mjs'   # unit test (node:test, কোনো dependency নেই)
node build.mjs       # dist/chrome + dist/firefox + dist/android
```

CI (`.github/workflows/ci.yml`): test + build + secret-pattern gate
(source ও `dist/` দুটোতেই) + zip; `main`-এ push হলে আলাদা release job
`v1.0.<run_number>` Release তৈরি করে। একটাই version গল্প: tag
`v1.0.<run>`, manifest version `1.0.<run>`, asset
`browser-agent-extension-chrome-v1.0.<run>.zip`,
`browser-agent-extension-firefox-unsigned-v1.0.<run>.zip` (unsigned,
AMO-তে সাইন করাতে হবে),
`browser-agent-extension-android-lemur-v1.0.<run>.zip`,
`browser-agent-extension-android-lemur-v1.0.<run>.crx` (packed, Lemur
import-এর জন্য; ephemeral সাইনিং চাবি — প্রতিবার ID বদলায়) ও
`SHA256SUMS.txt` (সব asset-এর checksum)। Version: `1.0.<run>` —
patch অংশটাই CI run number (semver-ধাঁচের, প্রতিটি রিলিজে বাড়ে)। একই Release আবার তৈরি/overwrite করা হয় না —
থাকলে CI জোরে fail করে।

গঠন: `src/logic.js` (খাঁটি লজিক — snapshot সাজানো, action parse, নিরাপত্তা,
stale-ref যাচাই, লেন/চাবি failover, লোকাল কমান্ড), `src/content.js`
(DOM snapshot + action), `src/panel.js` (এজেন্ট লুপ),
`src/background.js` (প্যানেল খোলা + কোন ট্যাব থেকে খোলা হয়েছে তা মনে রাখা)।

## ডকুমেন্টেশন

- [ইনস্টল গাইড](docs/install-guide.md) — Lemur (.crx/.zip), Firefox
  Android, Chrome, Firefox desktop ধাপে ধাপে।
- [গোপনীয়তা নীতি](docs/privacy-policy.md) ·
  [Listing লেখা (single source)](docs/listing-text.md) ·
  [Store listing খসড়া](docs/store-listing.md)
- [AMO signing প্রস্তুতি](docs/amo-signing-prep.md) ·
  [Reviewer notes](docs/reviewer-notes.md) ·
  [Repo setup checklist](docs/repo-setup-checklist.md) ·
  [Screenshot পরিকল্পনা](docs/screenshots/README.md)
- [SECURITY.md](SECURITY.md) — গোপনে vulnerability জানানোর পথ ·
  [CHANGELOG.md](CHANGELOG.md) · [CONTRIBUTING.md](CONTRIBUTING.md)

## অনুপ্রেরণা ও লাইসেন্স

ধারণার দিক থেকে nanobrowser (Apache-2.0 লাইসেন্সের ওপেন-সোর্স ব্রাউজার
এজেন্ট; per-site অনুমতি, ধাপের আগে যাচাই) ও অনুরূপ প্রকল্প থেকে
অনুপ্রেরণা নেওয়া হয়েছে; কোনো প্রকল্পের কোড এখানে কপি করা হয়নি — সব
কোড নতুন করে লেখা, তাই তাদের লাইসেন্সের শর্ত এই কোডে প্রযোজ্য নয়।
এই প্রজেক্টের লাইসেন্স MIT (`LICENSE` দেখুন)।

গোপনীয়তা নীতি: https://github.com/faridahmed6682-bussiness/browser-agent-extension/blob/main/docs/privacy-policy.md

## কোন ধারণা v1-এ আছে, কোনটা পরে

| ধারণা (উৎস) | অবস্থা |
|---|---|
| Text-DOM, নম্বর দেওয়া উপাদান (Page Agent ধাঁচ) | **v1** — snapshot-এ `[ref]` নম্বরসহ উপাদান |
| Indexed elements + ছোট typed action vocab + history (browser-use ধাঁচ) | **v1** — click/type/scroll/navigate/back/wait/done/ask, ধাপের ইতিহাস |
| Observe → confirm → cache → self-heal route replay (Stagehand ধাঁচ) | **v1 (সীমিত)** — observe/confirm + সীমিত route cache/replay (শুধু পরিষ্কার navigate/scroll/back/wait ও সাধারণ ক্লিক; query/credential-সহ URL, টাইপ/গোপন/ঝুঁকির ধাপ কখনো নয়), replay-তে প্রতি ধাপ যাচাই, মিল না হলে মডেল (self-heal); ফোনে প্রমাণ বাকি |
| Ask / per-site Allow-Ask-Block / ref expiry / pre-action visible-enabled যাচাই (Nanobrowser ধাঁচ) | **v1** |
| Role/name/ref snapshot + stale-ref error + post-action verify (Playwright ধাঁচ) | **v1** — mismatch হলে stale, কাজের পর change যাচাই |
| Numbered badge overlay + visible smooth cursor (Vimium ধাঁচ) | **v1** — নম্বর-ব্যাজ ও কার্সর দুটোই (ফোনে প্রমাণ বাকি) |
| Phone/OTP/card redaction (Stelee ধাঁচ) | **v1** |
| Loop detection + step cap + DOM truncation | **v1** — ৩ বার একই কাজে থামে, ধাপ ৫–৪০, ১০০ উপাদান/সীমিত লেখা |
| Multi-lane + multi-key failover | **v1** — 429/401-এ পরের চাবি, তারপর পরের প্রোভাইডার |
| লোকাল কমান্ড (Tier 0) | **v1** — খোলো/খুঁজো/স্ক্রল/পেছনে/থামো, মডেল ছাড়া, নিরাপত্তা গেটসহ |
| Route cache replay | **v1 (সীমিত)** — শুধু পরিষ্কার (query/fragment/credential ছাড়া, সংবেদনশীল path ছাড়া) navigate, scroll/back/wait ও সাধারণ ক্লিক, যাচাইসহ; টাইপ/গোপন/ঝুঁকির ধাপ ও সংবেদনশীল নির্দেশ কখনো cache হয় না, মিল না হলে মডেল |
| Batch action (৩–৫ একসাথে) | **পরে** — প্রতি action-এ পেজ বদলায়, ref stale হয়; নিরাপদ batch-এ মাঝখানে re-snapshot লাগবেই, লাভ কম, ঝুঁকি বেশি |
| Hedged request (২ প্রোভাইডার) | **পরে** — দ্বিগুণ কোটা খরচ ও cooldown হিসাব জটিল; v1-এ sequential failover |
| Vision/screenshot | **পরে** — v1 DOM-only; DOM খালি হলে ask |

যা **নয়**: Cypress/Lightpanda-ধাঁচের test runner বা headless engine নয়,
stealth/বট-শনাক্তকরণ এড়ানোর কোনো ব্যবস্থা নেই, আর কোনো paid cloud
সার্ভিসের ওপর নির্ভর করে না — আপনার নিজের চাবি, আপনার বেছে নেওয়া
প্রোভাইডার।
