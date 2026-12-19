# Public demo: download link for Android

The public build talks to a hosted API that accepts **only the demo accounts** (`LOGIN_MODE=demo`, OTP `123456`):
- shop `+91 99000 00001`
- customers `+91 99000 00002` to `…13`

The login screen has one-tap demo buttons. Voice goes to Gnani with the server's key.

## 1. Database: Neon (free)
1. Create a project at neon.tech in the region closest to Singapore.
2. Copy the **direct** connection string (not the `-pooler` one). It looks like `postgresql://…@ep-….aws.neon.tech/neondb?sslmode=require`.

## 2. API: Render (free)
1. In the Render dashboard, choose **New › Blueprint** and paste this repo's URL (public). Render reads `render.yaml`.
2. When asked, set the two secrets:
   - `DATABASE_URL`: the Neon string from step 1
   - `STT_API_KEY`: your Gnani key
3. Deploy. The build runs the migrations and seeds the demo data.
4. Check `https://udhar-se-udaan-api.onrender.com/health`, which should return `{"ok":true}`. If Render gave the service a different URL, put that URL in `apps/mobile/eas.json` under `EXPO_PUBLIC_API_URL`.

The free plan sleeps after 15 minutes idle, and the first request then takes about 30–50 s. Open `/health` a minute before a demo.

## 3. Android app: EAS (free)
```bash
npm i -g eas-cli
eas login                       # your expo.dev account
cd apps/mobile
eas init                        # once: links the project to your account
eas build -p android --profile preview
```
The build ends with a link and a QR code. Anyone can open it on Android to download and install the APK; they need to allow "install from this source" the first time. iPhone builds need a paid Apple developer account.

## Resetting the demo
Re-deploy on Render (Manual Deploy), or run `npm run -w apps/api db:seed` with the Neon `DATABASE_URL`. This wipes everything people did with the demo accounts (extra entries, added customers, consent, offers, Postpaid accounts, payments) and re-seeds. Demo accounts keep the same IDs, so installed apps stay logged in.

## What is still simulated
OTP, KYC, the lender, settlement, and money movement on repayment. See `docs/DEMO.md` and issue #33 before using real data.
