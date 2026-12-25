# Listing Text — Repo ও AMO-র জন্য লেখা

> খসড়া (Draft)। নাম/লিংক চূড়ান্ত হলে বসিয়ে নিন। বাংলা ও ইংরেজি দুটোই দেওয়া আছে।

---

## ১. GitHub Repo Description (এক লাইন)

**English (প্রস্তাবিত):**
> Browser agent extension for Firefox Android & desktop Chrome/Edge — reads the current page and acts on it using your own AI model provider and API key. No developer server; keys stay on your device.

**বাংলা:**
> Firefox Android ও ডেস্কটপ Chrome/Edge-এর জন্য ব্রাউজার এজেন্ট এক্সটেনশন — আপনার নিজের AI প্রোভাইডার ও API key দিয়ে পেজ পড়ে কাজ করে। ডেভেলপারের সার্ভার নেই; key আপনার ডিভাইসেই থাকে।

## ২. GitHub Topics (ট্যাগ)

```
browser-extension, firefox-addon, firefox-android, chrome-extension,
web-agent, ai-agent, browser-automation, llm, bring-your-own-key,
manifest-v3, javascript, privacy, self-distributed, amo
```

## ৩. AMO Summary (সংক্ষিপ্ত বিবরণ — ২৫০ অক্ষরের মধ্যে রাখুন)

**English:**
> An AI browser agent in your pocket: it reads the current page and clicks/types for you using your own model provider and API key. Works on Firefox Android. No developer server — your key and settings never leave your device.

**বাংলা:**
> পকেটে AI ব্রাউজার এজেন্ট: আপনার নিজের মডেল প্রোভাইডার ও API key দিয়ে বর্তমান পেজ পড়ে ক্লিক/টাইপের কাজ করে দেয়। Firefox Android-এ চলে। ডেভেলপারের সার্ভার নেই — key ও সেটিংস আপনার ডিভাইস ছাড়ে না।

## ৪. AMO Description (বিস্তারিত বিবরণ)

### English

**Browser Agent Extension** turns your browser into an agent you can instruct in plain words. Open any page, tell it what to do, and it reads the page, plans the steps, and clicks, types, and navigates for you — powered by the AI model provider **you** choose, with **your own API key**.

**Why it is different**
- **Your provider, your key:** bring your own API key for the model provider you trust. Nothing is locked to one vendor.
- **No developer server:** the extension talks directly from your browser to your chosen provider. The developer collects and stores nothing.
- **Keys stay local:** your API key and settings live only in your browser's local storage on your device.
- **Works on your phone:** signed for Firefox Android (install from file), and also runs on desktop Chrome/Edge and Firefox.
- **Safety gates:** password, OTP, and payment-card field values are excluded/redacted, and payment or irreversible actions always ask for your explicit confirmation first. Logins and payments stay in your own hands.

**How it works**
1. Install the extension and open its settings.
2. Choose your model provider and paste your own API key (stored only on your device).
3. Open a page, describe the task, and watch it work step by step — you can stop it at any time.

**Data use, plainly:** when you run a task, the visible text and element labels of the current page, its URL/title, and your instruction are sent only to the provider you chose, so the model can understand the page and act. Declared data collection: `websiteContent` and `browsingActivity`. No tracking, no ads, no data sale. See the privacy policy for full details.

### বাংলা

**Browser Agent Extension** আপনার ব্রাউজারকে এমন এক এজেন্টে পরিণত করে, যাকে সহজ কথায় নির্দেশ দেওয়া যায়। যেকোনো পেজ খুলে কী করতে হবে বলুন — এটি পেজ পড়ে, ধাপগুলো সাজিয়ে, আপনার হয়ে ক্লিক, টাইপ ও নেভিগেশনের কাজ করে দেয়। শক্তি আসে **আপনার নিজের বেছে নেওয়া** AI মডেল প্রোভাইডার ও **আপনার নিজের API key** থেকে।

**কেন এটি আলাদা**
- **আপনার প্রোভাইডার, আপনার key:** যেই প্রোভাইডারকে বিশ্বাস করেন তার key বসান; কোনো এক বিক্রেতার কাছে আটকে থাকতে হয় না।
- **ডেভেলপারের সার্ভার নেই:** এক্সটেনশন সরাসরি আপনার ব্রাউজার থেকে আপনার প্রোভাইডারের সঙ্গে কথা বলে। ডেভেলপার কিছুই সংগ্রহ বা সংরক্ষণ করেন না।
- **key থাকে লোকালে:** API key ও সেটিংস শুধু আপনার ডিভাইসের ব্রাউজার লোকাল স্টোরেজে থাকে।
- **ফোনেও চলে:** Firefox Android-এর জন্য সাইন করা (ফাইল থেকে ইনস্টল); ডেস্কটপ Chrome/Edge ও Firefox-এও চলে।
- **নিরাপত্তা গেট:** পাসওয়ার্ড, OTP ও কার্ডের ঘরের মান বাদ/ঢেকে দেওয়া হয়; পেমেন্ট বা অপরিবর্তনীয় কাজের আগে সবসময় আপনার স্পষ্ট অনুমতি চাওয়া হয়। লগইন ও পেমেন্ট আপনার নিজের হাতেই থাকে।

**যেভাবে কাজ করে**
1. এক্সটেনশন ইনস্টল করে সেটিংস খুলুন।
2. মডেল প্রোভাইডার বেছে নিজের API key বসান (শুধু আপনার ডিভাইসেই সংরক্ষিত)।
3. পেজ খুলে কাজের কথা বলুন, ধাপে ধাপে কাজ হতে দেখুন — যেকোনো সময় থামাতে পারবেন।

**ডেটা ব্যবহার, পরিষ্কারভাবে:** কাজ চালালে বর্তমান পেজের দৃশ্যমান লেখা ও উপাদানের লেবেল, পেজের URL/শিরোনাম এবং আপনার নির্দেশ শুধু আপনার বেছে নেওয়া প্রোভাইডারের কাছেই যায়, যাতে মডেল পেজ বুঝে কাজ করতে পারে। ঘোষিত ডেটা সংগ্রহ: `websiteContent` ও `browsingActivity`। ট্র্যাকিং নেই, বিজ্ঞাপন নেই, ডেটা বিক্রি নেই। বিস্তারিত গোপনীয়তা নীতিতে দেখুন।

## ৫. সংক্ষিপ্ত ট্যাগলাইন (ঐচ্ছিক, সোশ্যাল/রিলিজ নোটের জন্য)

- EN: "Your browser, your model, your key — an agent that works on your phone."
- BN: "আপনার ব্রাউজার, আপনার মডেল, আপনার key — ফোনেই চলা এজেন্ট।"

---

Developer: faridahmed6682-bussiness · Firefox (Gecko) ID: `agent@farid.browseragent` · Minimum versions: Firefox desktop 140.0, Firefox Android 142.0. Your API key stays in the extension's local storage on your device — there is no developer server.
