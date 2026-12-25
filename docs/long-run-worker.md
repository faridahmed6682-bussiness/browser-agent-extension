# বহু-ঘণ্টার আন-অ্যাটেন্ডেড কাজের ওয়ার্কার (Playwright / CDP)

ব্রাউজার এক্সটেনশনে OS ও ব্রাউজার ব্যাকগ্রাউন্ড ট্যাব ঘুমিয়ে দিতে পারে। ঘণ্টার পর ঘণ্টা নিরবচ্ছিন্ন কাজের জন্য ডেস্কটপ বা সার্ভারে আলাদা Node.js ওয়ার্কার হিসেবে `scripts/long-run-worker.mjs` ব্যবহার করুন।

## প্রস্তুতি

```bash
npm install -D playwright
npx playwright install chromium
```

## ব্যবহার

API চাবি শুধু পরিবেশ ভেরিয়েবলে (`GEMINI_API_KEY`, `GROQ_API_KEY`, বা `OPENROUTER_API_KEY`) দিন — কমান্ড লাইনে, ফাইলে বা চ্যাটে নয়।

```bash
GEMINI_API_KEY="..." node scripts/long-run-worker.mjs \
  --url "https://example.com" \
  --goal "কাজের নির্দেশ বাংলায় লিখুন" \
  --checkpoint "./tmp/job-1.json" \
  --max-steps 150 \
  --max-minutes 180
```

## আগের ধাপ থেকে আবার শুরু (`--resume`)

পাসওয়ার্ড, OTP বা পেমেন্ট পেজে ওয়ার্কার নিজেই থেমে চেকপয়েন্ট সেভ করে। নিজে সেই ধাপ শেষ করে চালিয়ে যান:

```bash
GEMINI_API_KEY="..." node scripts/long-run-worker.mjs \
  --resume \
  --checkpoint "./tmp/job-1.json"
```

## চালু থাকা Chrome-এর সাথে CDP সংযোগ

```bash
# Chrome চালু করুন: --remote-debugging-port=9222
GEMINI_API_KEY="..." node scripts/long-run-worker.mjs \
  --cdp "http://127.0.0.1:9222" \
  --url "https://example.com" \
  --goal "কাজের নির্দেশ"
```

## বিকল্প ইঞ্জিন: `agent-browser` (`vercel-labs/agent-browser`)

ভারী HTML-এর বদলে নেটিভ Accessibility Tree ও `@eN` রেফারেন্স ব্যবহার করে দ্রুত কাজ করতে চাইলে:

```bash
npm install -g agent-browser && agent-browser install
GEMINI_API_KEY="..." node scripts/long-run-worker.mjs \
  --engine agent-browser \
  --url "https://example.com" \
  --goal "কাজের নির্দেশ"
```

## নিরাপত্তা ও সীমাবদ্ধতা

- কোনো API চাবি, পাসওয়ার্ড, OTP বা কার্ড নম্বর চেকপয়েন্ট ফাইলে সেভ হয় না (ফাইল পারমিশন `0600`)।
- `src/logic.js`-এর একই সেফটি চেক ও লুপ/স্টল ডিটেকশন এখানেও চলে।
- চেকপয়েন্ট ২৪ ঘণ্টা পর মেয়াদোত্তীর্ণ হয়।
