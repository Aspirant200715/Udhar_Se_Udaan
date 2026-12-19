# Issue #8: merchant app manual test

Run the API against a migrated and seeded database, then start the Expo app on a physical Android/iOS device or simulator. The simulated OTP is `123456`; use merchant `+919900000001`.

1. **Shop dashboard and tabs**
   - Sign in as the merchant. Confirm the shop name, customer count, server outstanding balance, late-customer count and pending-draft count load.
   - Switch through Speak, Khata, Credit and Profile. Refresh and verify a server/API error is visible and can be retried.
   - Confirm Credit explains that its figures are not a credit score/approval and does not invent due-soon/on-time totals.
2. **Create a customer and khata**
   - In Khata, add a customer with a valid Indian phone, legal name and display name (for example `Sunita didi`).
   - Verify the customer appears in the list, and the detail screen shows the server-provided phone, current balance and empty history.
   - Try an invalid phone and verify it is rejected without a request.
3. **Voice review and confirm**
   - In Speak, choose Hindi, Kannada or English and hold the microphone control. Allow permission and release before 30 seconds.
   - Verify a transcript and editable customer, amount and transaction type are shown. A confidence below 70% must display the manual-review warning.
   - In mock STT mode, binary microphone audio returns the documented demo sample; choose the matching customer or manually enter another transaction.
   - Confirm the entry. Verify a pending write state, then the success banner/speech, updated server balance and ledger history. Before confirming, verify no new ledger entry is created.
   - Hold for 30 seconds and verify recording stops and the UI states the time limit. Deny microphone permission and verify manual-entry fields remain usable.
4. **Partial repayment**
   - Open the customer detail with a positive outstanding balance. Record a repayment smaller than the balance.
   - Verify the API-returned balance decreases by exactly the repayment amount, the repayment appears in history, and the soundbox banner/speech announces receipt.
   - Try an overpayment and verify the server error is shown, the balance is unchanged, and Retry is available for retryable failures.
5. **Retry behavior and outages**
   - Simulate API/network failure during a create or repayment. Verify pending → retryable error is visible; Retry resends the same logical attempt/idempotency key.
   - With the API unavailable, verify dashboard/khata failures are visible and refreshable; the app must not present stale data as a successful write.
