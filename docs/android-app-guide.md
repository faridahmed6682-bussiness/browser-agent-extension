# Android APK ও এক্সটেনশন বিল্ড গাইড

## গুরুত্বপূর্ণ নোট: রিপো ও ফিচার তালিকা

এই ওয়ার্কস্পেসে **`faridahmed6682-bussiness/browser-agent-extension`** রিপোর কোড রয়েছে (`src/`-এ ১০টি ফাইল, `npm test`-এ **৪৮৮/৪৮৮** পাস)। আপনার নির্দেশে উল্লেখিত `desktop-agent-extension` (`src/playbooks.js`, `src/skills-catalog.js`, `src/shop.js`, `src/shop-plus.js`, `src/scan.js`, `src/photoclear.js`, `src/pdf-lib.min.js`, `scripts/companion-bridge.mjs` এবং ৬৫২টি টেস্ট) এখানে ইমপোর্ট করা হয়নি।

সব বিদ্যমান ফাইল (`src/*`, `scripts/auto-fix/*`, `scripts/long-run-worker.mjs`, `scripts/pack-crx.mjs`, `assets/*`, `tests/*`, `build.mjs`, `server.js`) একদম অক্ষত রেখে `android/` ফোল্ডারে Kotlin + Dual-WebView র‍্যাপার যোগ করা হয়েছে।

---

## ১) Android APK বিল্ড (GitHub Actions — সবচেয়ে সহজ)

1. AI Studio-র **GitHub** বাটন দিয়ে এই প্রজেক্টটি আপনার নতুন GitHub রিপোতে পুশ করুন।
2. GitHub-এ **Actions** ট্যাব → **Android APK Build** → **Run workflow** চাপুন।
3. কাজ শেষ হলে **Artifacts** থেকে `browser-agent-android-debug-apk` ডাউনলোড করে unzip করুন।
4. ফোনে `app-debug.apk` ফাইলটি খুলে ইনস্টল করুন (*Unknown sources* অনুমতি দিলে ইনস্টল হবে)।

## ২) নিজের কম্পিউটারে APK বিল্ড (Android Studio / Gradle)

```bash
npm test
npm run build
node scripts/sync-android-assets.mjs
cd android
gradle assembleDebug   # অথবা Android Studio-তে android/ ফোল্ডারটি খুলুন
```

তৈরি APK পাবেন: `android/app/build/outputs/apk/debug/app-debug.apk`

## ৩) ব্রাউজার এক্সটেনশন বিল্ড (`dist/firefox`, `dist/chrome`, `dist/android`)

```bash
npm run build
```

- **Firefox Android**: `dist/firefox` (AMO-তে সাইন করা `.xpi` লাগবে — বিস্তারিত `docs/install-guide.md`)
- **Lemur / Quetta Android**: `dist/android` (`.crx` বা `.zip` হিসেবে **From .crx/.zip** দিয়ে ইনস্টল)
- **Desktop Chrome / Edge**: `dist/chrome` → `chrome://extensions` → Developer mode → **Load unpacked**

## ৪) নিরাপত্তা ও স্থাপত্য

- `src/*`-এর কোনো ফাইল বদলানো হয় না; `node scripts/sync-android-assets.mjs` সেগুলো হুবহু `android/app/src/main/assets/ext/`-এ কপি করে (শুধু কপি হওয়া `panel.html`-এ `android-bridge.js` ও `viewport-fit=cover` যুক্ত হয়)।
- কোনো API key বা secret অ্যাপে হার্ডকোড করা নেই; ইউজারের সেটিংস `EncryptedSharedPreferences` (`AES256-GCM`) দিয়ে ফোনেই সেভ থাকে।
- **প্যানেল WebView** (`appassets.androidplatform.net`) এবং **ব্রাউজার WebView** আলাদা রাখা হয়েছে, যাতে বাইরের ওয়েব পেজ `PanelBridge` বা স্টোরেজে কখনো অ্যাক্সেস না পায়।
- HTTPS-only (`usesCleartextTraffic="false"`), মাইক্রোফোন ও ফাইল আপলোড Android runtime permission / `ActivityResultContracts` দিয়ে পরিচালিত হয়।
- **ব্রাউজার** ট্যাবে ইউজার সরাসরি টাচ/টাইপ করলে এজেন্ট পজ হয়ে **এজেন্ট চালু করুন** ব্যানার দেখায়।
