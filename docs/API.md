# API contract (v1)

Envelope: `{ ok: true, data, requestId }` or `{ ok: false, error: { code, message, details? }, requestId }` (types in `packages/shared/src/api.ts`). Amounts are integer paise. 🔑 = requires `Idempotency-Key`.

**Source of truth:** `packages/shared/src/routes.ts` (route table + zod schemas). [`docs/openapi.yaml`](openapi.yaml) is generated from it with `npm run openapi -w packages/shared`, and CI fails if it is stale. This page is the human summary; a test keeps it in sync with the route table. Change routes only with the other owner's review.

**Nullable fields** are sent as `null`, never omitted (e.g. `direction`, `transcript`, `confirmedAt`). **Lists** use cursor pagination: `?cursor=&limit=` (1–100, default 20) and return `{ items, nextCursor }`.

`LedgerEntry.amountPaise` is always positive. `ADJUSTMENT` entries also carry `direction: 'INCREASE' | 'DECREASE'`; `UDHAAR` always increases the tab and `REPAYMENT` always decreases it, so those two types send `direction: null`. Reversals mark the original `REVERSED` and add a linked counter `ADJUSTMENT`; balance recomputation counts `CONFIRMED` + `REVERSED` rows and excludes `PENDING_CONFIRMATION` drafts and `DISCARDED` entries.

| Method & path | Who | Notes | Owner |
|---|---|---|---|
| POST `/v1/auth/otp/request` | public | simulated OTP, rate limited | Aspirant |
| POST `/v1/auth/otp/verify` | public | returns JWT + role | Aspirant |
| GET `/v1/merchants/me` | merchant | profile + dashboard totals | Karthikeya |
| GET `/v1/merchants/me/customers` | merchant | khata list with outstanding | Karthikeya |
| POST `/v1/merchants/me/customers` 🔑 | merchant | create/link customer by phone | Karthikeya |
| POST `/v1/voice/extract` | merchant | bounded base64 audio → transcript/name/amount/type/confidence suggestions; ambiguous parses need review; provider errors allow manual entry; no ledger write | Karthikeya |
| POST `/v1/scan/khata` | merchant | bounded base64 photo of a paper khata page → draft entries via Gemini Vision with model fallback & cache; no ledger write | Karthikeya |
| POST `/v1/ledger/entries` 🔑 | merchant | draft entry (`PENDING_CONFIRMATION`), body has `clientTxnId` | Karthikeya |
| POST `/v1/ledger/entries/:id/confirm` | merchant | → `CONFIRMED`, updates outstanding | Karthikeya |
| POST `/v1/ledger/entries/:id/discard` | merchant | discards own pending draft; repeat is a no-op | Karthikeya |
| POST `/v1/ledger/entries/:id/reverse` 🔑 | merchant | reversal entry, reason required | Karthikeya |
| POST `/v1/ledger/repayments` 🔑 | merchant | full/partial, allocated oldest-first; atomic balance update; `OVERPAYMENT` above outstanding | Karthikeya |
| GET `/v1/ledger/khata/:merchantCustomerId` | merchant (own) / customer (own) | entries + allocations | Karthikeya |
| POST `/v1/ledger/entries/:id/ack` | customer (own) | `ACKNOWLEDGED` or `DISPUTED` | Karthikeya |
| GET `/v1/intelligence/shortlist` | merchant | `CreditAssessment[]` with reasons | Karthikeya |
| GET `/v1/intelligence/my-invitation` | customer | own shortlist band and reasons per shop, computed on read (no writes); never says approved | Aspirant |
| GET `/v1/ledger/my-khatas` | customer | all khatas of this customer | Karthikeya |
| GET `/v1/consent` | customer | consent history | Aspirant |
| POST `/v1/consent` 🔑 | customer | grant `LENDER_DATA_SHARE` after OTP | Aspirant |
| POST `/v1/consent/:id/revoke` | customer (own) | immediate effect | Aspirant |
| POST `/v1/consent/assessments` 🔑 | customer | triggers simulated lender assessment, needs `GRANTED` consent | Aspirant |
| GET `/v1/credit/offers` | customer | offers with KFS | Aspirant |
| POST `/v1/credit/offers/:id/accept` 🔑 | customer | `OFFER_EXPIRED` if late; creates `PostpaidAccount` atomically | Aspirant |
| GET `/v1/credit/account` | customer | limit, available, outstanding, due date | Aspirant |
| POST `/v1/payments` 🔑 | customer | `{ merchantQr, amountPaise, clientTxnId }` → `PaymentAttempt` (`AUTHORIZED`, or `FAILED` with `failureReason`) | Aspirant |
| GET `/v1/payments/payee` | customer | `?qr=` → verified shop name for a scanned QR, shown before the customer confirms | Aspirant |
| GET `/v1/payments/:id` | customer (own) / merchant (own) | used to reconcile after a timeout | Aspirant |
| POST `/v1/payments/:id/settle` | internal | simulated settlement; duplicate call is a no-op | Aspirant |
| POST `/v1/payments/:id/reverse` | internal | void an `AUTHORIZED` payment and release the credit; repeat call is a no-op | Aspirant |
| POST `/v1/credit/account/repayments` 🔑 | customer | Postpaid repayment | Aspirant |
| GET `/v1/credit/account/history` | customer | Postpaid purchases and repayments, newest 50 each | Aspirant |
| GET `/v1/merchants/me/payments` | merchant | Postpaid payments received + settlement status | Aspirant |
| GET `/v1/ledger/consistency` | admin | recompute khata and Postpaid account balances from source rows; report drift | Karthikeya |
