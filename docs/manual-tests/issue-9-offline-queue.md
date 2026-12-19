# Issue #9: merchant offline queue manual test

Use a physical Android/iOS device or simulator signed in as merchant `+919900000001` (`123456` simulated OTP). Run the API with its migrated/seeded database. Start online so the app can load the merchant/customer list, then use the device's airplane mode to interrupt connectivity.

1. **Persist and show offline entries**
   - Open Khata and create a new customer with a valid Indian phone/name/display name. Confirm it appears with a pending-sync marker while offline.
   - For that local customer, queue a manual udhaar; queue two more entries for an existing server customer. Verify all three are listed in the device-saved queue, the online/offline indicator says offline, and the server-derived balance/history do not change.
2. **Reconnect and reconcile**
   - Disable airplane mode. Wait for automatic sync or press **Sync now**.
   - Verify the new customer syncs before its dependent udhaar, all three operations disappear from the pending queue, server history contains exactly three corresponding entries, and the server balance reflects confirmed entries only.
   - Restart the app and verify no duplicate entries or lingering pending rows appear.
3. **Interrupted sync**
   - Queue multiple writes, reconnect, and force-close the app during sync. Reopen online; verify the queue resumes and each client transaction appears at most once on the server.
4. **Server validation and retry**
   - Queue a request that will be rejected by current server validation (for example, use stale/merged customer state in a test environment). Verify it remains visible as `FAILED` or `CONFLICTED`, is not counted in the official balance, and exposes **Retry**.
   - Retry the item and confirm its `clientTxnId`/idempotency key remains the same. Correct the underlying customer issue where applicable, then verify it syncs or remains clearly conflicted rather than disappearing.
5. **Ordering and identity**
   - Create a customer offline and queue a ledger item for that customer before reconnecting. Confirm the item waits for the server customer ID and then syncs.
   - Sign out/sign in as a different account and verify the first account's local queue is not displayed or sent under the second account.
