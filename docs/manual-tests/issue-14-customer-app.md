# Issue #14: customer app, manual test on a phone

Setup: `docker compose up -d`, `npm run -w apps/api db:reset` (or migrate + seed), `npm run -w apps/api dev`. Start the app with `EXPO_PUBLIC_API_URL=http://<LAN-IP>:4000 npx expo start` in `apps/mobile` and open it in Expo Go. OTP is `123456`.

| # | Step | Expected |
|---|---|---|
| 1 | Log in as Sunita `+919900000002` | Customer app opens on **Khata · खाता** with the total owed across shops |
| 2 | Tap *Shree Ganesh Kirana* | History newest first; unchecked entries show **✓ Correct** and **Dispute** |
| 3 | Dispute an entry with a reason | Entry shows "You disputed"; the merchant app shows that entry as disputed (the reason is kept in the audit log, not shown in the merchant UI yet) |
| 4 | **Credit** tab | "You are invited to try Postpaid" with reasons from the khata, plus "This is an invitation, not a loan approval". The word "approved" appears nowhere |
| 5 | *Ask the agent*, pick हिंदी, then ಕನ್ನಡ, tap each question | The answer is shown and spoken in that language. "Is this a loan approval?" answers no |
| 6 | Continue to consent: untick *Repayment history* | "Send OTP" is disabled with an explanation; tick it again |
| 7 | Send OTP, enter `000000`, then `123456` | The wrong OTP shows an error and **does not log you out**; the correct one moves on to simulated KYC |
| 8 | Tick "These details are mine", then *Check my limit* | "Lender offer: ₹1,000 Postpaid limit", the simulated-lender reasons, and the rules version |
| 9 | *Read the Key Fact Statement*, then 🔊 Read aloud in हिंदी | All seven terms are shown and read aloud; *Stop* stops speech |
| 10 | Tick "I have read…", then *Accept and activate* | "Postpaid is active", then *Open wallet* shows ₹1,000 available |
| 11 | *Scan & pay*: allow the camera and scan the shop QR (or deny the camera and use *Use demo shop QR*) | The pay screen shows the **verified shop name** (Shree Ganesh Kirana) before any amount is charged; with the camera denied, the fallback still works. Paste an unknown QR: "not a shop on Udaan. Nothing was charged" |
| 12 | Pay ₹120 | "Paid ₹120 to Shree Ganesh Kirana on Postpaid"; the wallet shows ₹880 available and a due date 30 days out |
| 13 | Turn on airplane mode, pay ₹50, wait | "Confirming…", then **"Payment not confirmed yet · Don't start a new payment"** with *Check and finish this payment*. This step covers a request that never reached the server; a response lost **after** commit is covered by the API test `creates one payment when the same purchase is retried after a lost response` and the app test `pending.test.ts` |
| 14 | Force-close the app, turn airplane mode off, reopen, go to **Wallet** | An **Unfinished payment** card for ₹50 to Shree Ganesh Kirana; *Scan & pay* and *Repay* are disabled until it is settled |
| 15 | Tap *Check and finish it* | One ₹50 payment, never two (same idempotency key and clientTxnId); wallet ₹830; the card is gone |
| 15a | Start a ₹10 payment in airplane mode, log out, log in as the merchant, then back as Sunita | Nothing is sent under the merchant session; Sunita's Wallet shows the unfinished ₹10 payment again |
| 15b | Pay more than the available balance | Stored as failed: "Not enough Postpaid balance"; the balance is unchanged |
| 16 | *Repay* ₹170 | "Paid back ₹170. You now owe ₹0"; the due date clears |
| 17 | **Settings**, then *Revoke lender access* (2 taps from anywhere) | Sharing stops immediately; History shows when it stopped; Postpaid keeps working |
| 18 | Offer expires while reading: with an `OFFERED` offer, set `expiresAt` to one minute from now in the DB (`UPDATE "CreditOffer" SET "expiresAt" = now() + interval '1 minute' WHERE status = 'OFFERED'`), open the KFS and wait | After the minute, Accept is replaced by "This offer has expired"; *Check again* runs a fresh check (a reopened Credit tab treats an already-expired offer as gone and shows the invitation) |
| 19 | Consent with a lost response: in step 7 turn airplane mode on just after tapping *I agree* | "Could not confirm yet"; the scope ticks and OTP are frozen; after reconnecting, tapping again finishes with one consent (Settings shows one active) |
