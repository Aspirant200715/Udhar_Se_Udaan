# API contract (v1)

Envelope: `{ ok: true, data, requestId }` or `{ ok: false, error: { code, message, details? }, requestId }` (types in `packages/shared/src/api.ts`). Amounts are integer paise. 🔑 = requires `Idempotency-Key`. Full OpenAPI spec lands in issue #2; until then this table is the contract. Change it only with the other owner's review.

`LedgerEntry.amountPaise` is always positive. `ADJUSTMENT` entries also carry `direction: 'INCREASE' | 'DECREASE'`; `UDHAAR` always increases the tab and `REPAYMENT` always decreases it, so those two types omit `direction`. Reversals mark the original `REVERSED` and add a linked counter `ADJUSTMENT`; balance recomputation counts `CONFIRMED` + `REVERSED` rows and excludes `PENDING_CONFIRMATION` drafts.

| Method & path | Who | Notes | Owner |
|---|---|---|---|
| POST `/v1/auth/otp/request` | public | simulated OTP, rate limited | Aspirant |
| POST `/v1/auth/otp/verify` | public | returns JWT + role | Aspirant |
| GET `/v1/merchants/me` | merchant | profile + dashboard totals | Karthikeya |
| GET `/v1/merchants/me/customers` | merchant | khata list with outstanding | Karthikeya |
| POST `/v1/merchants/me/customers` 🔑 | merchant | create/link customer by phone | Karthikeya |
| POST `/v1/voice/extract` | merchant | audio → `VoiceExtraction` (no DB write) | Karthikeya |
| POST `/v1/ledger/entries` 🔑 | merchant | draft entry (`PENDING_CONFIRMATION`), body has `clientTxnId` | Karthikeya |
| POST `/v1/ledger/entries/:id/confirm` | merchant | → `CONFIRMED`, updates outstanding | Karthikeya |
| POST `/v1/ledger/entries/:id/reverse` 🔑 | merchant | reversal entry, reason required | Karthikeya |
| POST `/v1/ledger/repayments` 🔑 | merchant | partial allowed, `OVERPAYMENT` if > outstanding | Karthikeya |
| GET `/v1/ledger/khata/:merchantCustomerId` | merchant (own) / customer (own) | entries + allocations | Karthikeya |
| POST `/v1/ledger/entries/:id/ack` | customer (own) | `ACKNOWLEDGED` or `DISPUTED` | Karthikeya |
| GET `/v1/intelligence/shortlist` | merchant | `CreditAssessment[]` with reasons | Karthikeya |
| GET `/v1/ledger/my-khatas` | customer | all khatas of this customer | Karthikeya |
| POST `/v1/consent` 🔑 | customer | grant `LENDER_DATA_SHARE` after OTP | Aspirant |
| POST `/v1/consent/:id/revoke` | customer (own) | immediate effect | Aspirant |
| POST `/v1/consent/assessments` 🔑 | customer | triggers simulated lender assessment, needs `GRANTED` consent | Aspirant |
| GET `/v1/credit/offers` | customer | offers with KFS | Aspirant |
| POST `/v1/credit/offers/:id/accept` 🔑 | customer | `OFFER_EXPIRED` if late; creates `PostpaidAccount` atomically | Aspirant |
| GET `/v1/credit/account` | customer | limit, available, outstanding, due date | Aspirant |
| POST `/v1/payments` 🔑 | customer | `{ merchantQr, amountPaise, clientTxnId }` → `PaymentAttempt` | Aspirant |
| GET `/v1/payments/:id` | customer (own) / merchant (own) | used to reconcile after a timeout | Aspirant |
| POST `/v1/payments/:id/settle` | internal | simulated settlement; duplicate call is a no-op | Aspirant |
| POST `/v1/credit/account/repayments` 🔑 | customer | Postpaid repayment | Aspirant |
| GET `/v1/merchants/me/payments` | merchant | Postpaid payments received + settlement status | Aspirant |
| GET `/v1/ledger/consistency` | admin | recompute balances, report drift | Karthikeya |
