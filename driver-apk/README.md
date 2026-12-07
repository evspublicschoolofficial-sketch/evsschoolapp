# EVS Public School — APK Setup Guide

## 1. Parent, Teacher & Manager `.apk` (PWABuilder)
1. Deploy your latest web app so `https://<your-domain>/.well-known/assetlinks.json` is live.
2. Open **https://www.pwabuilder.com**, enter your live HTTPS URL, and click **Start → Package for Stores → Android**.
3. Set Package ID `com.evspublicschool.app` and download the ZIP.
4. Copy the SHA-256 fingerprint from PWABuilder's `assetlinks.json` into:
   - **Settings → Secrets / Env Vars** as `ASSETLINKS_SHA256` (easiest, no rebuild needed), OR
   - `public/.well-known/assetlinks.json`.
5. Share `app-release-signed.apk` from the ZIP via WhatsApp.

## 2. Driver Background GPS `.apk` (GitHub Actions — No Android Studio needed)
1. Push/sync this repository to GitHub.
2. Open **GitHub → Actions → Build Driver Background GPS APK → Run workflow**.
3. Enter your live School Server HTTPS URL if different from default and click **Run workflow**.
4. After ~3–4 minutes, download `EVS-Driver-Background-GPS-APK` from the workflow **Artifacts** section and install it on the driver's phone.
