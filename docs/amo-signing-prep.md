# AMO Signing প্রস্তুতি — Unlisted (Self-distributed) XPI

> ডেভেলপার: faridahmed6682-bussiness · Gecko ID: `agent@farid.browseragent` · Firefox desktop ন্যূনতম 140.0, Firefox Android ন্যূনতম 142.0। লক্ষ্য: Mozilla Add-ons (AMO) থেকে **unlisted** হিসেবে সাইন করিয়ে signed `.xpi` নেওয়া, যাতে Firefox Android (Galaxy A07) ও Firefox desktop-এ স্থায়ীভাবে ইনস্টল করা যায়। এটি সম্পূর্ণ **ফ্রি** — কোনো কার্ড/পেমেন্ট লাগে না।

## ১. ধারণাটা সহজভাবে

- Firefox শুধু **Mozilla-সাইন করা** এক্সটেনশন স্থায়ীভাবে ইনস্টল করতে দেয়।
- **Listed** = AMO-র পাবলিক দোকানে প্রকাশিত (সবার জন্য)।
- **Unlisted / self-distributed** = দোকানে দেখা যাবে না, শুধু সাইন করা ফাইলটি আপনি নিজে বিতরণ/ইনস্টল করবেন। আমাদের জন্য এটাই যথেষ্ট এবং সহজ।
- সাইন করা ফাইলটি Firefox Android-এ "Install Extension from File" দিয়ে ইনস্টল হয় (দেখুন `install-guide.md`)।

## ২. ফ্রি AMO অ্যাকাউন্ট তৈরি

1. যান: https://addons.mozilla.org — উপরে ডানদিকে **Log in / Register**।
2. Firefox account (Mozilla account) দিয়ে সাইন ইন করুন; অ্যাকাউন্ট না থাকলে ইমেইল দিয়ে ফ্রি অ্যাকাউন্ট খুলুন।
3. ইমেইল যাচাই (verification) সম্পন্ন করুন।
4. Developer Hub: https://addons.mozilla.org/developers/ — এখান থেকেই জমা (submit) দিতে হয়।
5. প্রথমবার developer agreement / শর্তাবলি মেনে নিতে হতে পারে — পড়ে সম্মতি দিন।

> টাকা লাগে না, কার্ডও লাগে না। অ্যাকাউন্টের ইমেইল/পাসওয়ার্ড কারো সঙ্গে ভাগ করবেন না; পাসওয়ার্ড চ্যাটে লিখবেন না।

## ৩. জমা দেওয়ার আগে manifest-এ যা থাকতেই হবে

`manifest.json`-এ নিচের অংশগুলো ঠিকঠাক থাকতে হবে, নাহলে AMO আপলোড আটকে দেবে:

### (ক) Gecko ID — স্থায়ী পরিচয়

```json
"browser_specific_settings": {
  "gecko": {
    "id": "agent@farid.browseragent",
    "strict_min_version": "140.0"
  },
  "gecko_android": {
    "strict_min_version": "142.0"
  }
}
```

- `gecko.id` একবার ঠিক করলে **সারাজীবন একই রাখতে হবে** — বদলালে সেটি নতুন এক্সটেনশন হিসেবে গণ্য হবে, আগের ইনস্টলের উপর আপডেট হবে না, সেটিংস/key হারাবে।
- ID-র ফরম্যাট: ইমেইলের মতো (`নাম@ডোমেইন`) অথবা `{UUID}` আকারে। নিজের নিয়ন্ত্রণে থাকা ডোমেইন/নাম ব্যবহার করা ভালো।
- `gecko_android` অংশটি Firefox Android সমর্থনের ঘোষণা — এটি না থাকলে Android-এ ইনস্টল/সামঞ্জস্য নিয়ে সমস্যা হতে পারে। `strict_min_version` উপরের মতোই রাখুন: Firefox desktop `140.0`, Firefox Android `142.0` — এগুলোই `build.mjs`-এর manifest-এ বসানো আসল মান।

### (খ) Data collection permissions — ডেটা সংগ্রহের ঘোষণা

Firefox-এর নতুন নিয়মে ডেটা সংগ্রহের ঘোষণা manifest-এই দিতে হয়:

```json
"browser_specific_settings": {
  "gecko": {
    "id": "agent@farid.browseragent",
      "data_collection_permissions": {
        "required": ["websiteContent", "browsingActivity", "websiteActivity",
                     "searchTerms", "authenticationInfo"]
      }
  }
}
```

- আমাদের ক্ষেত্রে: পেজের লেখা/লেবেল/গোপন নয় এমন ঘরের মান = `websiteContent`, URL/শিরোনাম/লিংক = `browsingActivity`, ক্লিক/টাইপের ইতিহাস = `websiteActivity`, নির্দেশ/খোঁজা শব্দ = `searchTerms`, লগইন-প্রসঙ্গ ও প্রোভাইডারের কাছে পাঠানো API key = `authenticationInfo` (বিস্তারিত `privacy-policy.md`-তে)।
- এই ঘোষণা গোপনীয়তা নীতির সঙ্গে **হুবহু মিলতে হবে** — নীতিতে যা লেখা, manifest-এও তাই; বাড়তি বা কম ঘোষণা review-তে আটকাতে পারে।
- কোনো ডেটাই সংগ্রহ না হলে `required: ["none"]` দিতে হয় — আমাদের ক্ষেত্রে প্রযোজ্য নয়, কারণ পেজের লেখা প্রোভাইডারের কাছে যায়।
- সঠিক সিনট্যাক্স/ক্যাটাগরির তালিকা জমা দেওয়ার সময় AMO-র ডকুমেন্টেশন থেকে যাচাই করে নিন — নিয়ম হালনাগাদ হতে পারে।

**ভয়েসের ক্যাটাগরি — manifest বদল বাকি (জমার আগে অবশ্যই):** উপরের পাঁচটি ক্যাটাগরিই এখন `build.mjs`-এর manifest-এ `required`; `optional` তালিকা নেই। কিন্তু Gemini Live-এ মাইকের শব্দ Google-এ যায়, আর Web Speech (`bn-BD`)-এ শব্দ ব্রাউজারের speech service-এ যেতে পারে — Mozilla-র taxonomy-তে কণ্ঠস্বরের recording = `personallyIdentifyingInfo`, বলা/কল-জাতীয় যোগাযোগ = `personalCommunications`। এই দুটি এখন ঘোষিত নয়, তাই **এই অবস্থায় AMO-তে জমা দিলে ঘোষণা অসম্পূর্ণ**। সিদ্ধান্ত: ভয়েস ঐচ্ছিক (লিখে সব কাজ চলে, মাইক শুধু চাপে চালু), তাই সুপারিশ **`optional: ["personalCommunications", "personallyIdentifyingInfo"]`** — required হলে ভয়েস-না-ব্যবহারকারীদেরও ইনস্টলের শর্তে মেনে নিতে হবে। তবে optional একা যথেষ্ট নয়: Firefox optional ডেটা-অনুমতি নিজে থেকে দেয় না, তাই কোডে মাইক/Live শুরুর আগে `permissions.request({ data_collection: [...] })` + `permissions.getAll()` যাচাইয়ের runtime gate বানাতে হবে (এখন কোডে নেই; ব্যবহারকারী `about:addons`-এর *Permissions and data* থেকে বন্ধও করতে পারবেন)। gate না বানালে বিকল্প: দুটিকে `required`-এ যোগ করা। কোন পথ নেওয়া হলো তা ঠিক করে `build.mjs` + `privacy-policy.md` + `reviewer-notes.md` একসঙ্গে হালনাগাদ করতে হবে — এই ডকস-ট্র্যাক manifest ছোঁয়নি।

### (গ) Version — প্রতিটি signed বিল্ডে বাড়াতে হবে

- প্রতিবার সাইন করাতে গেলে `manifest.json`-এর `"version"` আগের signed সংস্করণের চেয়ে **বেশি** হতে হবে (যেমন `1.0.0` → `1.0.1` → `1.0.2`)।
- একই version দ্বিতীয়বার জমা দিলে AMO প্রত্যাখ্যান করবে ("version already exists")।
- সহজ নিয়ম: প্রতিটি রিলিজের আগে patch নম্বর এক বাড়িয়ে দিন এবং কোথায় কোন version সাইন হলো তা নোট করে রাখুন।

### (ঘ) অন্যান্য যাচাই

- `name`, `description`, `icons` (অন্তত 48px ও 96px/128px) ঠিক আছে কিনা।
- `permissions` শুধু যতটুকু সত্যিই লাগে ততটুকুই — বাড়তি permission review-তে প্রশ্ন তুলবে। host permission লাগলে যতটা সম্ভব সীমিত রাখুন; সব সাইটে চললে তার কারণ submission নোটে ব্যাখ্যা করুন।
- দূরবর্তী (remote) কোড চালানো যাবে না — সব JS এক্সটেনশনের ভেতরেই থাকতে হবে। `eval`/remote script review-তে আটকাবে।

## ৪. Unlisted জমা দেওয়ার ধাপ

1. GitHub Release থেকে **হুবহু প্রকাশিত** `browser-agent-extension-firefox-unsigned-v1.0.<run>.zip` ফাইলটি ডাউনলোড করুন — নিজে আবার build/ZIP করবেন না, প্রকাশিত ফাইলটাই সাইন করাতে হবে (exact published zip)। এর root-এই `manifest.json` আছে; AMO সাইন করে `.xpi` ফেরত দেবে।
2. Developer Hub → **Submit a New Add-on**।
3. "How will you distribute this add-on?" — **On your own (self-distributed / unlisted)** বেছে নিন। (AMO-র পাবলিক তালিকায় প্রকাশের অপশনটি বেছে নেবেন না।)
4. ZIP ফাইল আপলোড করুন। AMO স্বয়ংক্রিয় যাচাই (validation) চালাবে — error থাকলে ঠিক করে আবার আপলোড করুন।
5. **Source code জমা** চাইলে: আমরা plain JS শিপ করি (bundler/minify ছাড়া), তাই আপলোড করা ফাইলই source — আলাদা source ZIP সাধারণত লাগে না। তবে যদি কখনো bundling/minification যোগ হয়, তখন মূল source + build নির্দেশনা জমা দিতে হবে (নিচে ৫ নম্বর অংশ দেখুন)।
6. Reviewer-এর জন্য নোট: `docs/reviewer-notes.md`-এর লেখাটা হুবহু বসান
   (কেন `<all_urls>`, ডেটা কোথায় যায়, কীভাবে পরীক্ষা করবেন)। নিজের
   key reviewer-কে দেবেন না — reviewer নিজের key বসিয়ে পরীক্ষা করবেন।
   Privacy policy URL হিসেবে দিন: https://github.com/faridahmed6682-bussiness/browser-agent-extension/blob/main/docs/privacy-policy.md
7. জমা সম্পন্ন হলে validation/review শেষে **signed `.xpi`** ডাউনলোডের লিংক পাবেন (Developer Hub → আপনার add-on → Versions)। সেটিই ফোনে ইনস্টল করার ফাইল।

## ৫. Source submission — আমাদের অবস্থান

- **আগে থেকেই প্রস্তুত থাকুন:** AMO source চাইলে এই repo-র tagged tree-টাই source ZIP হিসেবে জমা দিন, সঙ্গে build নির্দেশনা: Node 20+, কোনো dependency নেই, `node build.mjs --version 1.0.<run>` চালালে `dist/firefox/` তৈরি হয়, আর জমা দেওয়া zip হলো সেই `dist/firefox/`-এর ভেতরের ফাইলগুলো (root-এ `manifest.json`)। **plain JavaScript**, কোনো bundler (webpack/vite/esbuild) বা minification নয় — আপলোড করা কোডই পাঠযোগ্য source, `src/` থেকে `dist/`-তে ফাইল হুবহু কপি হয় (শুধু manifest তৈরি হয় build-এ)।
- ভবিষ্যতে bundling যোগ হলে: মূল source ZIP + README-তে build-এর ধাপ (কোন কমান্ডে, কোন tool/version দিয়ে build হয়) জমা দিতে হবে, এবং build করে যেন হুবহু একই ফাইল পাওয়া যায়।
- তৃতীয় পক্ষের লাইব্রেরি ব্যবহার হলে সেগুলোর নাম/সংস্করণ/লাইসেন্স নোটে উল্লেখ করুন; minified লাইব্রেরি থাকলে তার source/লিংক দিতে হতে পারে।

## ৬. Review বাস্তবতা — যা আশা করা উচিত

- Unlisted হলেও **স্বয়ংক্রিয় যাচাই সবসময় হয়**; কিছু ক্ষেত্রে মানুষের (manual) review-ও হতে পারে, বিশেষ করে ব্যাপক permission (সব সাইটে access) থাকলে।
- সময়: স্বয়ংক্রিয় সাইন অনেক সময় দ্রুত (মিনিটের মধ্যে) হয়ে যায়, কিন্তু manual review-তে গেলে **কয়েক দিনও লাগতে পারে** — নির্দিষ্ট সময়ের নিশ্চয়তা নেই। রিলিজের পরিকল্পনায় এই সময়টা হাতে রাখুন।
- প্রত্যাখ্যানের সাধারণ কারণ: manifest ভুল, ডেটা ঘোষণা ও privacy policy-র অমিল, বাড়তি permission-এর ব্যাখ্যা না থাকা, remote code, অস্পষ্ট (obfuscated) কোড।
- প্রত্যাখ্যান হলে কারণসহ বার্তা আসবে — ঠিক করে **version বাড়িয়ে** আবার জমা দিন।
- নীতি ভাঙলে AMO সাইন করা সংস্করণ বাতিল (blocklist) করতে পারে — তাই privacy policy ও ঘোষণা সবসময় সত্য ও হালনাগাদ রাখুন।

## ৭. চেকলিস্ট (প্রতিটি রিলিজের আগে)

- [ ] `version` আগের signed সংস্করণের চেয়ে বেশি
- [ ] `gecko.id` অপরিবর্তিত (`agent@farid.browseragent`)
- [ ] `gecko_android` ঘোষণা আছে (desktop `140.0` / Android `142.0`)
- [ ] `data_collection_permissions` = `websiteContent` + `browsingActivity` + `websiteActivity` + `searchTerms` + `authenticationInfo`, privacy policy-র সঙ্গে মিলিয়ে
- [ ] **ভয়েসের ঘোষণা ঠিক করা হয়েছে** — `personalCommunications` + `personallyIdentifyingInfo` হয় `optional` + runtime `permissions.request`/`getAll` gateসহ, নয়তো `required`-এ; বর্তমান পাঁচ-ক্যাটাগরির manifest দিয়ে জমা নয় (উপরে §৩খ দেখুন)
- [ ] Privacy policy URL: https://github.com/faridahmed6682-bussiness/browser-agent-extension/blob/main/docs/privacy-policy.md
- [ ] Reviewer নোট `docs/reviewer-notes.md` থেকে হুবহু; source ZIP + build নির্দেশনা হাতের কাছে
- [ ] ZIP-এর root-এ `manifest.json`; কোনো key/.env/গোপন ফাইল নেই
- [ ] Firefox desktop-এ temporary add-on হিসেবে পরীক্ষা করা হয়েছে
- [ ] Reviewer নোট হালনাগাদ
- [ ] Signed `.xpi` ডাউনলোড করে Galaxy A07-তে ইনস্টল পরীক্ষা
