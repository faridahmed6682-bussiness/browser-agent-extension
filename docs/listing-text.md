# Listing Text — Browser Agent (Repo ও AMO-র জন্য লেখা)

> **এই ফাইলটাই listing লেখার একমাত্র উৎস (single source)।** Repo setup
> checklist ও AMO জমা এখান থেকে হুবহু নেবে — অন্য কোথাও আলাদা সংস্করণ
> রাখা যাবে না। নাম সব জায়গায় **Browser Agent**।

---

## ১. GitHub Repo Description (এক লাইন)

**English (প্রস্তাবিত):**
> Browser agent extension for Lemur/Firefox Android & desktop Chrome — reads the current page and acts on it using your own AI provider and API key. No developer server; your key stays on your device.

**বাংলা:**
> Firefox Android ও ডেস্কটপ Chrome-এর জন্য ব্রাউজার এজেন্ট এক্সটেনশন — আপনার নিজের AI প্রোভাইডার ও API key দিয়ে পেজ পড়ে কাজ করে। ডেভেলপারের সার্ভার নেই; key ডিভাইসে সেভ থাকে, যায় শুধু আপনার বেছে নেওয়া প্রোভাইডারের কাছে।

## ২. GitHub Topics (ট্যাগ)

```
browser-automation, browser-extension, ai-agent, firefox-extension,
chrome-extension, webextension, manifest-v3, browser-agent, web-automation
```

## ৩. AMO Summary (সংক্ষিপ্ত বিবরণ — ২৫০ অক্ষরের মধ্যে রাখুন)

**English:**
> AI browser agent: reads the current page and clicks/types using your own model provider and API key. For Firefox Android, Lemur Android and desktop Chrome. No developer server; your key stays on your device.

**বাংলা:**
> AI ব্রাউজার এজেন্ট: নিজের মডেল প্রোভাইডার ও API key দিয়ে পেজ পড়ে ক্লিক/টাইপ করে। Firefox Android, Lemur Android ও ডেস্কটপ Chrome-এর জন্য। ডেভেলপারের সার্ভার নেই; key ডিভাইসেই থাকে।

## ৪. AMO Description (বিস্তারিত বিবরণ)

### English

**Browser Agent** turns your browser into an agent you can instruct in plain words. Open any page, tell it what to do, and it reads the page, plans the steps, and clicks, types, and navigates for you — powered by the AI model provider **you** choose, with **your own API key**.

**Why it is different**
- **Your provider, your key:** bring your own API key for the model provider you trust. Nothing is locked to one vendor.
- **No developer server:** the extension talks directly from your browser to your chosen provider. The developer collects and stores nothing.
- **Your key, your provider:** your API key is stored in your browser's local storage and sent only to the provider you choose (HTTPS enforced; the only http exception is a localhost dev endpoint you configure yourself), never to a developer server.
- **Phone paths (proof owed):** Lemur Browser on Android (install the android-lemur zip) and Firefox Android signed XPI; also desktop Chrome (121+) and Firefox. Edge is unproven and no phone path is phone-proven yet.
- **Safety gates:** password, OTP, and payment-card field values are excluded/redacted by heuristic detection, recognised payment/delete/submit actions ask for your explicit confirmation first (payment/delete even in Allow mode), and the agent pauses on secret steps for you to finish by hand, then resumes the rest. Logins and payments stay in your own hands.

**How it works**
1. Install the extension and open its settings.
2. Choose your model provider and paste your own API key (stored on your device, sent only to that provider).
3. Open a page, describe the task, and watch it work step by step — you can stop it at any time.

**Data use, plainly:** when you run a task, the visible text and element labels of the pinned tab's page, non-secret field values, link hrefs (query/fragment stripped), its URL (query/fragment stripped)/title, your instruction, and the step history including typed text are sent only to the provider you chose. Declared data collection: `websiteContent`, `browsingActivity`, `websiteActivity`, `searchTerms`, `authenticationInfo`. No tracking, no ads, no data sale. Privacy policy: https://github.com/faridahmed6682-bussiness/browser-agent-extension/blob/main/docs/privacy-policy.md

### বাংলা

**Browser Agent** আপনার ব্রাউজারকে এমন এক এজেন্টে পরিণত করে, যাকে সহজ কথায় নির্দেশ দেওয়া যায়। যেকোনো পেজ খুলে কী করতে হবে বলুন — এটি পেজ পড়ে, ধাপগুলো সাজিয়ে, আপনার হয়ে ক্লিক, টাইপ ও নেভিগেশনের কাজ করে দেয়। শক্তি আসে **আপনার নিজের বেছে নেওয়া** AI মডেল প্রোভাইডার ও **আপনার নিজের API key** থেকে।

**কেন এটি আলাদা**
- **আপনার প্রোভাইডার, আপনার key:** যেই প্রোভাইডারকে বিশ্বাস করেন তার key বসান; কোনো এক বিক্রেতার কাছে আটকে থাকতে হয় না।
- **ডেভেলপারের সার্ভার নেই:** এক্সটেনশন সরাসরি আপনার ব্রাউজার থেকে আপনার প্রোভাইডারের সঙ্গে কথা বলে। ডেভেলপার কিছুই সংগ্রহ বা সংরক্ষণ করেন না।
- **key আপনার, প্রোভাইডার আপনার:** API key ডিভাইসের লোকাল স্টোরেজে সেভ থাকে, পাঠানো হয় শুধু আপনার বেছে নেওয়া প্রোভাইডারের কাছে (https বাধ্যতামূলক; একমাত্র http ব্যতিক্রম নিজের বসানো localhost dev endpoint), ডেভেলপারের সার্ভারে কখনো নয়।
- **ফোনের পথ (প্রমাণ বাকি):** Android-এ Lemur Browser (android-lemur zip) ও Firefox Android signed XPI; ডেস্কটপ Chrome (121+) ও Firefox-এও চলে। Edge-এ পরীক্ষা হয়নি, ফোনের কোনো পথই এখনো ফোনে প্রমাণিত নয়।
- **নিরাপত্তা গেট:** পাসওয়ার্ড, OTP ও কার্ডের ঘরের মান heuristic শনাক্তকরণে বাদ/ঢেকে দেওয়া হয়; চেনা পেমেন্ট/মোছা/সাবমিট কাজের আগে স্পষ্ট অনুমতি চাওয়া হয় (Allow মোডেও পেমেন্ট/মোছায়); গোপন ধাপে এজেন্ট থেমে আপনাকে দিয়ে করিয়ে বাকিটা এগিয়ে নেয়। লগইন ও পেমেন্ট আপনার নিজের হাতেই থাকে।

**যেভাবে কাজ করে**
1. এক্সটেনশন ইনস্টল করে সেটিংস খুলুন।
2. মডেল প্রোভাইডার বেছে নিজের API key বসান (ডিভাইসে সংরক্ষিত, যায় শুধু ওই প্রোভাইডারের কাছে)।
3. পেজ খুলে কাজের কথা বলুন, ধাপে ধাপে কাজ হতে দেখুন — যেকোনো সময় থামাতে পারবেন।

**ডেটা ব্যবহার, পরিষ্কারভাবে:** কাজ চালালে নির্দিষ্ট ট্যাবের পেজের দৃশ্যমান লেখা ও উপাদানের লেবেল, গোপন নয় এমন ঘরের মান, লিংকের ঠিকানা (query/fragment বাদে), পেজের URL (query/fragment বাদে)/শিরোনাম, আপনার নির্দেশ এবং টাইপ করা লেখাসহ ধাপের ইতিহাস শুধু আপনার বেছে নেওয়া প্রোভাইডারের কাছেই যায়। ঘোষিত ডেটা সংগ্রহ: `websiteContent`, `browsingActivity`, `websiteActivity`, `searchTerms`, `authenticationInfo`। ট্র্যাকিং নেই, বিজ্ঞাপন নেই, ডেটা বিক্রি নেই। গোপনীয়তা নীতি: https://github.com/faridahmed6682-bussiness/browser-agent-extension/blob/main/docs/privacy-policy.md

## ৫. সংক্ষিপ্ত ট্যাগলাইন (ঐচ্ছিক, সোশ্যাল/রিলিজ নোটের জন্য)

- EN: "Your browser, your model, your key — an agent that works on your phone."
- BN: "আপনার ব্রাউজার, আপনার মডেল, আপনার key — ফোনেই চলা এজেন্ট।"

---

Developer: faridahmed6682-bussiness · Firefox (Gecko) ID: `agent@farid.browseragent` · Minimum versions: Firefox desktop 140.0, Firefox Android 142.0, Chrome 121. Your API key is stored on your device and sent only to the provider you choose — there is no developer server. Privacy policy: https://github.com/faridahmed6682-bussiness/browser-agent-extension/blob/main/docs/privacy-policy.md
