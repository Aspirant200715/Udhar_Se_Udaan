# Architecture

Prototype for the Paytm Build for India AI Hackathon. All lending, KYC, UPI and settlement are **simulated**. Nothing moves real money and nothing claims a real lender integration.

## 1. Stack and why

| Layer | Choice | Why / trade-off |
|---|---|---|
| App | Expo + React Native + TypeScript, one app with merchant and customer modes | Fast to demo on any Android phone; swap to bare RN later if native modules need it |
| API | Node 20 + Fastify + TypeScript, **modular monolith** | One deployable, clear module folders; no microservices needed at this scale |
| DB | PostgreSQL 16 + Prisma | Real transactions, row locks and unique constraints, which the money logic depends on |
| Contracts | `packages/shared` (zod schemas, route table, enums, money helpers) → generated `docs/openapi.yaml` | Both apps import the same types so nobody invents an interface |
| Voice | `SttProvider` interface: deterministic `mock` (default), Sarvam or Gnani Vachana STT (`STT_PROVIDER`); local deterministic extractor | Demo works offline with the mock; provider keys (`STT_API_KEY`) live only in the server environment |
| Auth | Phone + **simulated** OTP, JWT | Real OTP/KYC is out of scope |

Not used on purpose: Redis, queues, Kafka, Kubernetes. Postgres locks and constraints cover every race below.

## 2. Modules and owners

| Module (`apps/api/src/modules`) | Owns | Owner |
|---|---|---|
| `auth` | Login, JWT, guards in `lib/auth.ts`: `requireAuth`, `requireRole`, `assertKhataAccess`, `requireMerchantCustomer` | @Aspirant200715 |
| `merchants` | Merchant profile, khata list/create, dashboard aggregates | @Karthikeya63056 |
| `ledger` | Ledger entries, confirm, reverse/adjust, ack/dispute, repayments, consistency check | @Karthikeya63056 |
| `voice` | Audio → transcript → `VoiceExtraction` | @Karthikeya63056 |
| `intelligence` | Repayment analytics, explainable shortlist (`CreditAssessment`) | @Karthikeya63056 |
| `consent` | Consent grant/revoke, consent-gated lender assessment (simulated) | @Aspirant200715 |
| `credit` | Offers, KFS, Postpaid activation | @Aspirant200715 |
| `payments` | QR purchase, payment state machine, settlement, Postpaid repayment | @Aspirant200715 |
| `lib/` (errors, db, idempotency) and `packages/shared` | Shared foundation; changes need the other owner's review | both, see CODEOWNERS |

Cross-module calls go through exported service functions, never another module's tables directly. Example: `credit` asks `intelligence.getLatestAssessment(merchantCustomerId)`.

## 3. Data model

Schema: `apps/api/prisma/schema.prisma`. Money is integer **paise** everywhere.

```mermaid
erDiagram
  User ||--o| Merchant : is
  User ||--o| Customer : is
  Merchant ||--o{ MerchantCustomer : "khata with"
  Customer ||--o{ MerchantCustomer : "khata with"
  MerchantCustomer ||--o{ LedgerEntry : has
  LedgerEntry ||--o{ RepaymentAllocation : "repayment pays"
  MerchantCustomer ||--o{ CreditAssessment : "AI shortlist"
  Customer ||--o{ ConsentRecord : gives
  ConsentRecord ||--o{ LenderAssessment : allows
  LenderAssessment ||--o| CreditOffer : produces
  CreditOffer ||--o| PostpaidAccount : activates
  PostpaidAccount ||--o{ PaymentAttempt : spends
  PaymentAttempt ||--o| MerchantSettlement : settles
  PostpaidAccount ||--o{ PostpaidRepayment : repaid
```

**Balances.** Ledger rows are the source of truth. `MerchantCustomer.outstandingPaise` and `PostpaidAccount.availablePaise/outstandingPaise` are caches that change only inside the transaction that writes the underlying row. `GET /v1/ledger/consistency` (admin) recomputes from rows and reports drift.

**Database safety rails.** Raw SQL CHECK constraints back up the service rules: every `amountPaise` on money rows is `> 0` (`LedgerEntry`, `RepaymentAllocation`, `PaymentAttempt`, `MerchantSettlement`, `PostpaidRepayment`); `MerchantCustomer.outstandingPaise >= 0`; `PostpaidAccount.outstandingPaise >= 0`; `0 <= PostpaidAccount.availablePaise <= PostpaidAccount.limitPaise` (init migration); `CreditOffer.limitPaise > 0`, `PostpaidAccount.limitPaise > 0`, `LenderAssessment.limitPaise >= 0` (follow-up migration); and `ADJUSTMENT` rows must have a `direction` while `UDHAAR`/`REPAYMENT` must not (follow-up migration). The demo seed writes directly to these tables (until the ledger service in #5/#6 exists) and recomputes cached balances from the inserted ledger rows.

**Ledger integrity.** Entries are append-only. A wrong confirmed entry is fixed with `reverse` (marks it `REVERSED`, writes a linked counter `ADJUSTMENT` with the opposite `direction`) or a direct `ADJUSTMENT`. `ADJUSTMENT` amounts stay positive; `direction` (`INCREASE`/`DECREASE`) carries the sign, while `UDHAAR` always adds and `REPAYMENT` always subtracts. Recomputing a khata sums `CONFIRMED` and `REVERSED` rows and excludes `PENDING_CONFIRMATION` drafts and `DISCARDED` entries, so a `REVERSED` original plus its linked counter nets to zero. `DISCARDED` is terminal and reserved for drafts that never changed the balance; `REVERSED` means a confirmed row was countered. A customer dispute sets `customerAck = DISPUTED` and keeps the original. Only `CONFIRMED` + `ACKNOWLEDGED` entries count as repayment evidence for scoring. The demo seed includes two disputed rows, one unconfirmed draft and one reversed pair for UI and scoring tests; its dates are relative to the day it runs, so tests must not snapshot exact timestamps.

**Voice extraction (#7).** `POST /v1/voice/extract` authenticates a merchant, validates bounded base64 audio, transcribes through `SttProvider` (offline mock, Sarvam or Gnani Vachana), then parses the transcript locally into suggestions. Merchant customer-name matching only queries khatas owned by the caller; matches are candidates, never an automatic customer ID selection. The extractor returns a nullable amount/type when ambiguous or unrecognized and a confidence score so the client can force review below 0.7. Multiple amounts are deliberately ambiguous. It never writes ledger rows; after the merchant reviews the result, the client submits a separate draft entry. Transcriptions are single-flighted by audio SHA-256 for two minutes; only the short-lived process-memory cache stores text, and provider failures are not cached. STT calls have a timeout and per-IP rate limit; provider errors direct the user to manual entry.

**Merchant mobile app (#8/#10).** The merchant tabs call the existing merchant and ledger API contracts; balances and customer data are server-owned and refreshed after successful writes. Speak is hold-to-record with a 30-second automatic stop, language selection, manual-review fields and a separate explicit confirmation. A UDHAAR is created as a pending draft then confirmed; repayment uses the atomic repayment endpoint and displays the returned server balance/history. Retries reuse the same idempotency key for the same create/repayment attempt. The soundbox is a local speech-synthesis announcement plus visible banner, not a real payment/Soundbox integration. The Credit tab uses the server-side repayment shortlist and merchant insights; its “within 30 days” measure is an analytics proxy, not an agreed due date, and it never claims eligibility or approval.

**Repayment intelligence (#10).** `GET /v1/intelligence/shortlist` is merchant-authenticated and scoped to that merchant's khatas. It persists a versioned `CreditAssessment` when the current assessment changes and returns human-readable reasons and aggregate merchant insights. Only confirmed, acknowledged, non-reversed ledger entries (and active repayment allocations to eligible acknowledged udhaar) contribute repayment evidence; drafts, disputed rows and reversed pairs are excluded. Fewer than three fully repaid tabs yields `INSUFFICIENT_EVIDENCE`. Rules use ledger behavior only and do not use sensitive demographic attributes. The 30-day “on-time” measure is explicitly a proxy because the ledger has no contractual due date.

**Repayments (#6).** A repayment is a confirmed `REPAYMENT` plus oldest-first `RepaymentAllocation` rows, written with the cached balance update and audit record in one transaction. The khata row is locked before checking the cached outstanding and calculating allocations; concurrent confirmations use the same lock, so a repayment always observes their committed result. An allocation is active only while both linked entries are `CONFIRMED`; historical links stay stored after reversal but do not consume allocation capacity. Eligible debt rows are confirmed `UDHAAR` entries and confirmed, non-reversal `ADJUSTMENT INCREASE` entries. The allocation column keeps its legacy `udhaarEntryId` name, but can reference either eligible debt type. Disputed confirmed debt remains repayable because dispute status affects acknowledgement, not the debt balance. A request above the khata balance, or one that cannot be fully allocated to remaining eligible debt, is rejected rather than writing an unallocated repayment. `GET /v1/ledger/consistency` recomputes khata balances from confirmed/reversed ledger rows and Postpaid account caches from authorized/settled payments and repayment rows.

## 4. The 11 states we never blur

Ledger activity → repayment behaviour → **AI shortlist** (`CreditAssessment`, not approval) → **consent** (`ConsentRecord`) → **lender assessment** (simulated) → **offer** → **acceptance** → **activation** (`PostpaidAccount`) → **purchase authorization** (`PaymentAttempt.AUTHORIZED`) → **merchant settlement** (`MerchantSettlement`) → **customer repayment** (`PostpaidRepayment`). UI copy must name the stage it shows. The shortlist screen never says "approved".

## 5. State machines

```mermaid
stateDiagram-v2
  direction LR
  state "Ledger entry" as L {
    [*] --> PENDING_CONFIRMATION: voice/manual draft
    PENDING_CONFIRMATION --> CONFIRMED: merchant confirms
    CONFIRMED --> REVERSED: reversal entry written
  }
  state "Offer" as O {
    [*] --> OFFERED
    OFFERED --> ACCEPTED: accept before expiresAt
    OFFERED --> DECLINED
    OFFERED --> EXPIRED
  }
  state "Payment" as P {
    [*] --> CREATED
    CREATED --> AUTHORIZED: credit reserved
    CREATED --> FAILED
    CREATED --> EXPIRED
    AUTHORIZED --> SETTLED: merchant settlement
    AUTHORIZED --> REVERSED: credit released
  }
```

Payment transitions are enforced by `canTransition()` in `packages/shared/src/payments.ts` **and** by conditional updates (`UPDATE ... WHERE status = 'CREATED'`). A client timeout is not a state: the app calls `GET /v1/payments/:id` (or re-POSTs with the same idempotency key) before showing failure.

## 6. Atomic operations, locking and idempotency

| Operation | Rows in one transaction | Concurrency guard | Idempotent by |
|---|---|---|---|
| Create ledger entry | `LedgerEntry` (+ `AuditLog`) | unique `(merchantCustomerId, clientTxnId)` | `clientTxnId` + `Idempotency-Key` |
| Confirm entry | `LedgerEntry.status`, `MerchantCustomer.outstandingPaise/version` | `SELECT ... FOR UPDATE` on `MerchantCustomer`; `UPDATE ... WHERE status='PENDING_CONFIRMATION'` | status check (second confirm is a no-op) |
| Record repayment | `LedgerEntry`, `RepaymentAllocation[]`, `MerchantCustomer` | row lock on `MerchantCustomer`, re-read outstanding inside the lock | `clientTxnId` |
| Reverse / adjust | original + counter `LedgerEntry`, `MerchantCustomer` | row lock; unique `reversesEntryId` (one reversal per entry) | unique constraint |
| Accept offer + activate | `CreditOffer`, `PostpaidAccount` | `UPDATE offer ... WHERE status='OFFERED' AND expiresAt > now()`; unique `PostpaidAccount.offerId` | unique constraint + key |
| Authorize purchase | `PaymentAttempt`, `PostpaidAccount` | `UPDATE account SET availablePaise = availablePaise - $amt WHERE id=$id AND availablePaise >= $amt AND status='ACTIVE'` (0 rows → stored `FAILED` payment, `failureReason: INSUFFICIENT_CREDIT`, HTTP 200) | row lock on `PostpaidAccount` before the `clientTxnId` lookup; unique `(accountId, clientTxnId)` |
| Settle | `MerchantSettlement`, `PaymentAttempt.status` | unique `paymentAttemptId`; `UPDATE payment ... WHERE status='AUTHORIZED'` | unique constraint (duplicate callback is a no-op) |
| Reverse purchase | `PaymentAttempt.status`, `PostpaidAccount` | row lock on `PostpaidAccount`; purchase must have nothing repaid under the oldest-first rule; `UPDATE payment ... WHERE status='AUTHORIZED'`, then release | status check (repeat call is a no-op) |
| Postpaid repayment | `PostpaidRepayment`, `PostpaidAccount` | row lock on `PostpaidAccount` before the `clientTxnId` lookup; conditional update `WHERE outstandingPaise >= $amt` | unique `(accountId, clientTxnId)` |

Rules: any failure rolls back the whole transaction; nothing returns success before commit. Isolation is Postgres default `READ COMMITTED` plus the row locks / conditional updates above. Lock `MerchantCustomer` (or `PostpaidAccount`) before child rows to reduce deadlocks. `withTxRetry(fn)` in `apps/api/src/lib/tx.ts` retries the whole transaction up to three times on deadlocks (`40P01`) or serialization failures (`40001`), including Prisma's `P2034`; each attempt has a 10-second timeout. Keep transaction callbacks short and database-only: never perform STT/LLM/provider calls, network requests, or other slow/non-transactional work inside them. The callback must only use the supplied transaction for writes. Defer external effects until commit, or enqueue them transactionally.

**Idempotency** (`apps/api/src/lib/idempotency.ts`): every POST that **creates** a financial record (ledger entry, reversal, repayment, consent, assessment, offer acceptance, payment, Postpaid repayment) needs an `Idempotency-Key` header; the routes are marked `idempotent: true` in `packages/shared/src/routes.ts`. POSTs that only **move an existing record to a new state** (confirm, ack, revoke, settle) take no key: a repeat finds the record already in the target state and returns it unchanged, enforced by `UPDATE ... WHERE status = ...` and unique constraints (one settlement per payment).

- The scope is the authenticated user and the method plus route template. The fingerprint includes the JSON body, route params, and query; reordering JSON object keys does not change it. Same key + different input returns `IDEMPOTENCY_KEY_REUSED`; a matching active claim returns `REQUEST_IN_PROGRESS`; a completed match replays the original status and data with the current request ID.
- The claim is committed before the mutation starts. The mutation, its audit rows and the validated replay record commit together. An unhandled business failure (including a 4xx such as `OVERPAYMENT`) rolls back and releases the claim; it is **not replayed**. Clients must treat a 4xx as final for that attempt. If the user corrects the request or starts a logically new attempt, use a new key; reuse the prior key only for retries of the identical request when its outcome is uncertain. An abandoned claim can be reclaimed after two minutes. A replaced owner cannot commit its writes. Keys expire after 24 hours and the API sweeps expired rows hourly. Business unique constraints still protect record identity beyond the key's lifetime.
- `route(app, contract(method, path, true), handler, options)` enables the wrapper and gives `handler(input, tx)` a typed transaction. Use it for all mutation writes and return response data to `route()`. Put access checks that must also run on replay in `options.authorize`; keep state-dependent checks and locks for the mutation inside the transaction.

**Khata ledger (#5):** creating a ledger entry creates only a `PENDING_CONFIRMATION` row and never changes the cached balance. Confirm/reverse/ack lock `MerchantCustomer` first and the target entry second. Confirmation applies the signed effect once; another confirm is a no-op, while a reversed entry cannot be confirmed. A reversal keeps the original as `REVERSED` and adds a confirmed, linked `ADJUSTMENT` with the opposite `direction`; it is rejected if that would make the balance negative. Historical repayment allocations stay attached to their entries; #6's effective allocation/repaid calculations must ignore an allocation if either its repayment entry or its udhaar entry is `REVERSED`. A customer can acknowledge or dispute only their own confirmed entries; both outcomes remain visible on the entry, and a simulated SMS `Notification` is queued for the merchant in the same transaction. Customer and merchant list/detail reads apply ownership filters before returning ledger data.

**Audit and correlation:** `audit(tx, action, { type, id }, metadata, req)` in `apps/api/src/lib/audit.ts` writes through the caller's transaction and records the actor and request ID when available. Pass only explicitly chosen business metadata, never tokens, OTPs, or full phone numbers. The API echoes a valid `X-Request-Id` (1–128 letters, digits, dots, underscores or hyphens) or generates one. Use the same request ID in structured logs and failure/success envelopes; log route templates rather than raw URLs and avoid putting secrets in free-form log messages. Unexpected 500s log their stack only outside production to make local failures diagnosable; production logs retain only error type/code to avoid leaking error-message data.

**Merchant dashboard aging:** `lateCustomerCount` counts khatas with at least one confirmed, non-reversed `UDHAAR` or `ADJUSTMENT INCREASE` created more than 30 days ago that still has an unallocated balance. Confirmed repayments' active allocations reduce each tab's remaining amount; customer acknowledgement is not required for this merchant-facing aging view. The ledger schema has no contractual due-date field yet, so this is an aging proxy, not a claim that an agreed due date has passed.

**Overpayment policy:** a udhaar repayment larger than the outstanding balance is rejected with `OVERPAYMENT` (the merchant can record the extra as a separate advance later). Balances can never go negative: enforced by the check in the transaction and a DB `CHECK` constraint.

## 7. Offline-first ledger (merchant app)

Draft entries and offline-created customers are stored in the merchant app's SQLite database before any network write. Each ledger operation retains one client-generated `clientTxnId` and matching idempotency key. The queue sends operations oldest first; ledger entries referencing locally-created customers wait until the customer has synced and acquired a server ID. Retries use exponential backoff with jitter (1 s → 60 s cap), resume on connectivity and app restart, and preserve IDs across uncertain outcomes. A successfully-created server draft ID is persisted before confirmation; a permanent confirmation failure triggers a discard request so orphan drafts are not left pending. Validation errors stay `FAILED`; missing/merged customers and other non-retryable resource conflicts stay `CONFLICTED`. Transient errors retry automatically and become visible `FAILED` items after eight attempts; failed and conflicted rows remain available for manual retry. Pending queue entries are clearly separate from server ledger history and are never included in the official balance. SQLite rows are scoped to the signed-in user, use `PRAGMA user_version` migrations, and authentication tokens remain in SecureStore. Sync announcements are emitted only for operations actually completed by the queue.

## 8. Auth, security and privacy

- Login is phone + **simulated** OTP (`DEV_OTP`, default `123456`; nothing is sent or logged). OTPs are single-use, expire after 5 minutes, lock after 5 wrong tries, and requests are rate-limited per phone. A customer a shop already added gets a login created and linked on first sign-in.
- Routes are registered with `route(app, contract(method, path), handler)` from `apps/api/src/lib/route.ts`, which applies the guards for the route's `caller` from `packages/shared/src/routes.ts`, validates params/query/body with the shared zod schemas, wraps the `{ ok, data, requestId }` envelope, and (outside production) checks the response against the contract.
- Every route except `/health` and `/v1/auth/*` requires a JWT (HS256 only, issuer/audience checked). Guards (`apps/api/src/lib/auth.ts`): `requireAuth` and `requireRole(...)` (applied automatically from the route's `caller`), plus `assertKhataAccess(authOf(req), id)` / `requireMerchantCustomer(idOf)` for khata ownership: a merchant can only touch `MerchantCustomer` rows with its `merchantId`, a customer only rows with its own `customerId`. Enforced in the API, not just in the app.
- Customers can't write or edit a lender assessment. They can only trigger the simulated assessment (`POST /v1/consent/assessments`) under an active consent. The body carries only `consentId`, so the decision and the limit always come from the server-side rules.
- Lender reads of khata data check for a `GRANTED` consent and write a `LENDER_DATA_READ` audit row. Revoking consent blocks new assessments immediately.
- **Consent** (`apps/api/src/modules/consent`): `POST /v1/consent` needs a fresh OTP from `/v1/auth/otp/request` for the customer's own phone. Login and consent share one `OtpStore`, so a code is consumed once. A wrong OTP returns `VALIDATION_FAILED`, not `UNAUTHENTICATED`, so the app doesn't sign the customer out. The OTP is checked inside the grant transaction, once per request. If that transaction then fails for good, the code is already used up and the customer requests a new one (acceptable for the simulated OTP). A customer has at most one `GRANTED` consent per purpose: a new grant takes a `Customer` row lock and revokes the old one (`reason: SUPERSEDED`). Revoke is safe to repeat and keeps the first `revokedAt`. Another customer's consent id returns `NOT_FOUND`.
- **Simulated lender assessment** (`POST /v1/consent/assessments`): the handler locks the `Customer` row and then the consent row (`FOR UPDATE`), and re-reads the consent. Grant, assessment and offer acceptance all take the `Customer` lock first, so an approval can't create an offer while an account is being activated. It requires `GRANTED`, purpose `LENDER_DATA_SHARE` and scopes `KHATA_SUMMARY` + `REPAYMENT_HISTORY` (otherwise `CONSENT_REQUIRED`). In the same transaction it reads the features of every khata the customer has, at all shops, via `getCustomerRepaymentFeatures(tx, …)` from the intelligence service, writes the `LenderAssessment` and the `LENDER_DATA_READ` audit row. A concurrent revoke waits for that commit, and any assessment starting after the revoke sees `REVOKED`. The rules are deterministic (`simulated-lender-v1` in `consent/lender.ts`):
  - fewer than 3 repaid tabs → `REFER`
  - an acknowledged tab unpaid for more than 60 days, or under 60% of tabs cleared within 30 days → `DECLINED`. Disputed or unacknowledged tabs never trigger the aging decline, and a khata with a zero balance has no open tab (it may have been written off by an adjustment).
  - more than 2 disputes → `REFER`
  - otherwise `APPROVED` with a ₹250–₹1,000 limit built from listed bonuses

  The request body carries only `consentId`, so the client can't set the decision or the limit. Each assessment stores the `rulesVersion` that produced it.
- **Offers and activation** (`apps/api/src/modules/credit`):
  - **Creating an offer.** An `APPROVED` assessment creates a `CreditOffer` in the same transaction through `createOfferForAssessment(tx, …)`. The offer stores its Key Fact Statement and expires after 7 days. The KFS is fixed when the offer is created. Its `kfsVersion` is `kfs-v1-<hash of the terms>`, so any change to the terms makes a new version.
  - **One open offer.** A new approval supersedes the customer's open offer: the old one becomes `EXPIRED` with an audit reason of `SUPERSEDED`. A customer who already has an account gets no new offer.
  - **Accepting.** The request locks the `Customer` row, so all accepts by one customer run one at a time. It requires the exact `kfsVersion` the customer was shown (otherwise `CONFLICT`) and returns `CONFLICT` if the customer already has an account. It then runs `UPDATE "CreditOffer" ... WHERE status = 'OFFERED' AND "expiresAt" > now()` against the database clock at that statement (`clock_timestamp()`, not the transaction-start `now()`), and creates the `PostpaidAccount` in the same transaction. Zero rows updated means `OFFER_EXPIRED` and no account. The unique `PostpaidAccount.customerId` and `offerId` are the backstop; a violation maps to `CONFLICT`. The accepted KFS version is recorded in the `CREDIT_OFFER_ACCEPTED` audit row.
  - **Expiry.** A job runs every minute and marks `OFFERED` offers whose `expiresAt` has passed as `EXPIRED` (`FOR UPDATE SKIP LOCKED`, 500 per run, one audit row each). Reads report such offers as `EXPIRED` even before the job runs, using the database clock like acceptance and the job.
  - **Due date.** Repayments clear the oldest purchases first. `dueDate` is `interestFreeDays` (from the accepted KFS) after the oldest purchase that isn't fully repaid, and `null` when nothing is outstanding.
- **Customer app** (`apps/mobile/src/screens/customer`, #14): tabs for Khata, Credit, Wallet and Settings.
  - **Invitation.** `GET /v1/intelligence/my-invitation` returns the customer's own shortlist band and reasons per shop. They are computed on read and nothing is stored. No screen calls the shortlist or the invitation an approval. The lender result is shown as "Lender offer", labelled simulated.
  - **Agent and KFS.** The vernacular agent and the KFS read-aloud use fixed scripts (`agentScript.ts`, Hindi, Kannada and English) with `expo-speech`.
  - **Money-moving writes.** Consent, assessment, accept, pay and repay each keep one idempotency key (and `clientTxnId`) per attempt.
    - **Saved before sending.** A payment or repayment is saved in SecureStore (`pending.ts`), per user, with its fixed payload and IDs, before the first send. Leaving the screen, restarting the app or signing out can't turn it into a second transaction. The Wallet shows it as unfinished and blocks new payments until the server gives a definite answer.
    - **Resend, don't look up.** Payments and repayments time out after 15 s. On an uncertain outcome the app resends the same request, because a client that lost the response has no payment id to look up. If the first request never arrived, the resend completes it, and the UI says so ("Check and finish this payment").
    - **Session binding.** Each write captures the token of the session that started it (`bindSession`) and stops resending once that session ends. A superseded session's `UNAUTHENTICATED` never signs out the new user.
    - **Consent.** An uncertain consent grant freezes its scopes and OTP and reconciles against `GET /v1/consent`.
  - **QR.** The QR comes from `expo-camera`, or from a demo shop QR when the camera is denied. Before any charge it is resolved to the verified shop name (`GET /v1/payments/payee`), and the customer confirms name and amount together. Authorization checks the QR again.
  - **History.** `GET /v1/credit/account/history` returns the latest 50 payments and 50 repayments, labelled as recent activity.
- **Payments** (`apps/api/src/modules/payments`, #13). The account always satisfies outstanding = AUTHORIZED + SETTLED − repayments, and available = limit − outstanding. Every balance change is a single conditional `UPDATE` on `PostpaidAccount`; nothing reads a balance and then writes it.
  - **Purchase.** The QR must match `Merchant.qrCode` (otherwise `NOT_FOUND`). The request inserts `PaymentAttempt(CREATED)`, then reserves credit `WHERE status='ACTIVE' AND availablePaise >= amount`. One row updated means `AUTHORIZED`. Zero rows means `FAILED`, with `failureReason` `INSUFFICIENT_CREDIT`, or `ACCOUNT_NOT_ACTIVE` when the account was suspended first. Insufficient credit is therefore not an error response: the failed attempt is a stored record returned with HTTP 200, so a retry replays it rather than charging again. `CREATED` is never visible outside the transaction.
  - **Retries.** A retry with the same `Idempotency-Key` replays the stored response. The same `clientTxnId` under a new key returns the existing payment; with a different amount or shop it is `VALIDATION_FAILED`. Purchases and repayments lock the `PostpaidAccount` row before looking up the `clientTxnId`, so a concurrent retry waits and then gets the first result. A client that lost the response, and so has no payment id, recovers by retrying with the same `clientTxnId`. If the unique constraint is ever hit anyway, the response is `REQUEST_IN_PROGRESS` and the client retries.
  - **Settle** (internal). `AUTHORIZED → SETTLED` plus one `MerchantSettlement` (unique `paymentAttemptId`). A duplicate or concurrent callback returns the existing settlement. Settlement doesn't change the customer's balance.
  - **Reverse** (internal). `AUTHORIZED → REVERSED` and the credit is released in the same transaction. A repeat or concurrent reverse is a no-op and never releases twice. Settle and reverse race on `WHERE status='AUTHORIZED'`, so exactly one wins. Reverse locks the account and applies the same oldest-first repayment rule as billing (`allocateRepayments` in the credit service). A purchase with any repaid part can't be reversed (`INVALID_STATE_TRANSITION`), even when later purchases keep the total outstanding high; that would be a refund, which the pilot doesn't support.
  - **Repayment.** `WHERE outstandingPaise >= amount`, otherwise `OVERPAYMENT`. It is allowed on a suspended account. The same `clientTxnId` replays the existing repayment.
  - **State machine.** Every transition is checked with `canTransition` and applied with `UPDATE ... WHERE status = from`.
- Zod validation on every body, 1 MB body limit, rate limit on auth and voice routes, logs redact tokens, OTPs and phone numbers. Secrets only from env (`.env.example`).
- Scoring never uses gender, caste, religion or similar. Thin history gives `INSUFFICIENT_EVIDENCE`, not a low score.

## 9. Testing

**End to end (#15).** `apps/api/test/e2e/` drives the API in-process, the same way it runs in production, against the test DB:
- the 20-step demo flow
- a race suite: identical repayments, double activation, competing purchases, duplicate settlement, and revoke vs assessment
- a failure suite: DB down (a real server process with Postgres unreachable), timeout after commit, an expired offer on a fixed clock, revoked consent, and failed transcription

The suites run after the unit and API tests (`npm test -w apps/api`), one file at a time. Each resets the demo data before and after, and checks `GET /v1/ledger/consistency` for zero drift. `npm run demo:reset` rebuilds the local DB for a demo in seconds; the walkthrough is in `docs/DEMO.md`.

Each issue ships its own unit tests. Money-moving issues also ship **real parallel** tests (`Promise.all` against a test DB) that assert the final DB state: two identical repayments → one row; two purchases over the limit → one succeeds; double activation → one account; duplicate settlement callback → one settlement. Issue #15 adds the 20-step end-to-end demo flow and failure tests (timeout after commit, revoked consent, expired offer).
