# Demo script: Udhaar se Udaan (5 minutes)

The same 20 steps run automatically in `apps/api/test/e2e/demo-flow.test.ts` on every CI run, so the flow below is known to work against the current code.

## Before you start (about 2 minutes, once)

1. Laptop and phone on the same Wi-Fi. Expo Go installed on the phone.
2. `docker compose up -d`, then `npm run demo:reset`. This drops and rebuilds the local DB with the demo shop and 12 customers and takes a few seconds. **It deletes all local data.**
3. `npm run api:dev`. In a second terminal: `cd apps/mobile && npx expo start`, then scan the QR code with Expo Go. See CONTRIBUTING for `EXPO_PUBLIC_API_URL`.
4. Logins use OTP `123456`:
   - **shopkeeper** (Shree Ganesh Kirana): `+919900000001`
   - **Sunita**: `+919900000002`
   - With one phone, log out between roles. Two phones are smoother.

Voice runs on the offline mock by default: any recording becomes "Sunita didi, ₹340 udhaar". For real speech, see *Voice demo* in CONTRIBUTING.md.

## The story (about 5 minutes)

| Time | Who | Do | Say |
|---|---|---|---|
| 0:00 | Shopkeeper | Log in and show the dashboard | "This shop already keeps a paper khata. Here it's on the phone." |
| 0:30 | Shopkeeper | **Speak** tab: record, review the suggestion (Sunita didi, ₹340, udhaar), confirm | "Voice only suggests. Nothing is written until the shopkeeper confirms." |
| 1:00 | Shopkeeper | **Khata** › Sunita: record ₹100 paid back | "Partial repayments clear the oldest udhaar first." |
| 1:20 | Shopkeeper | **Credit** tab: Sunita is at the top, with reasons | "An explainable shortlist, not a loan decision." |
| 1:40 | Sunita | Log in. **Khata**: total across shops; tap ✓ on the ₹340 entry | "She sees and confirms every entry. A wrong one can be disputed." |
| 2:10 | Sunita | **Credit**: invitation with reasons. *Ask the agent* in हिंदी / ಕನ್ನಡ | "Plain-language answers, read aloud in her language." |
| 2:40 | Sunita | Consent: two scopes, OTP `123456`, then simulated KYC and *Check my limit* | "No data reaches the lender without her OTP consent, and every read is audited." |
| 3:10 | Sunita | Lender offer, then the KFS with 🔊 *Read aloud*, then *Accept* | "Approval, acceptance and activation are separate steps. She accepts the exact KFS she saw." |
| 3:40 | Sunita | **Wallet** › *Scan & pay*: scan the shop QR (or *Use demo shop QR*), check the shop name, pay ₹120 | "The verified shop name is shown before any money moves." |
| 4:10 | Sunita | **Wallet**: "Paid ₹120 to Shree Ganesh Kirana", available balance down by ₹120, due date 30 days out | "The shop is paid from the Postpaid line, so her khata stays clean. The shop's settlement feed is the API `GET /v1/merchants/me/payments`; the merchant app doesn't show it yet." |
| 4:30 | Sunita | **Wallet** › *Repay* ₹120, then **Settings** › *Revoke lender access* | "Repay any time. Revoking takes two taps and works immediately." |

## If something goes wrong on stage

- **Voice fails:** the app says so and offers manual entry. Type ₹340 instead; the rest is unchanged.
- **Camera denied:** tap *Use demo shop QR (Shree Ganesh Kirana)*.
- **Network drops mid-payment:** the app shows "Payment not confirmed yet". Reconnect and tap *Check and finish this payment*. It is never charged twice.
- **Need a clean slate:** `npm run demo:reset`, then log in again. Takes under a minute.

## What is simulated (say it if asked)

- OTP (fixed `123456`)
- KYC
- The lender and its rules (`simulated-lender-v1`)
- Settlement to the shop (an internal callback, run by the E2E suite)
- Money movement for repayments

The shortlist and the lender use fixed, explainable rules, not a trained model.
