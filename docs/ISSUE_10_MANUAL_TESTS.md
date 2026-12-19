# Issue #10 manual checks

These device/provider checks supplement the automated scoring, API, and offline-queue tests.

## Merchant Credit tab

1. Sign in as a seeded merchant and open **Credit**.
2. Confirm customers sort by repayment band, each assessment has at least two reasons and a model version, and the aggregate outstanding/aging/on-time figures load.
3. Confirm the thin-history customer shows “More repayment history needed” and no numeric score.
4. Confirm the 30-day explanation says this is an analytics proxy, not an agreed due date, and the screen makes no lender eligibility/approval claim.
5. Sign in as a second merchant with a shared customer but no ledger history; confirm only that merchant's khata and an insufficient-evidence assessment are shown.

## Offline queue

1. With connectivity disabled, create a local customer and a udhaar entry for that customer. Confirm both remain visibly queued and do not change the server balance/history.
2. Restore connectivity. Confirm the customer syncs before the ledger operation, and the successful transaction announcement appears only after its operation completes.
3. Force a permanent confirmation error after draft creation. Confirm the draft is discarded and the queue tells the merchant to create a new entry after correcting the issue.
4. Restart the app with queued work present and confirm the queue resumes without duplicate entries.
5. Upgrade an install containing the previous SQLite schema and verify queued customers/entries remain accessible after the owner-column and `user_version` migrations.

## Voice provider

1. On a physical device, hold to record in Hindi, Kannada, and English; release to stop, then review and explicitly confirm the extracted suggestion.
2. Confirm the upload uses the device's `.m4a` recording and `audio/m4a`, and permission denial/manual-entry fallback remain usable.
3. With `STT_PROVIDER=sarvam` and valid server credentials, record a short real utterance and verify transcript, amount/type suggestions, and manual correction. Do not treat extraction as a ledger write.

**Status:** These physical-device and live Sarvam checks have not been run in the current environment.
