# Working on Udhaar se Udaan

## Setup
```bash
cp .env.example apps/api/.env
npm install
npm run db:up                 # Postgres in Docker (port from DB_PORT, default 5432)
npm run db:migrate            # prisma migrate dev
npm run db:seed               # demo merchant, 12 customers, ~90 days of khata
npm run api:dev               # http://localhost:4000/health
npm run mobile:dev            # Expo
```

- **Port 5432 already taken?** Run `DB_PORT=5433 npm run db:up` (PowerShell: `$env:DB_PORT=5433; npm run db:up`) and change the port in `DATABASE_URL` in `apps/api/.env` to match. Docker Compose reads `DB_PORT` from the shell or a root `.env`.
- **Demo logins:** OTP is simulated; use `123456` (`DEV_OTP`). Merchant `+919900000001` (Shree Ganesh Kirana), customer `+919900000002` (Sunita). Any number a shop added as a customer can also log in.
- **App on a real phone:** set `EXPO_PUBLIC_API_URL=http://<laptop LAN IP>:4000` in `apps/mobile/.env` (localhost on the phone is the phone itself); phone and laptop on the same Wi-Fi.
- **New API route:** add it to `packages/shared/src/routes.ts` first, regenerate `docs/openapi.yaml`, then implement it with `route(app, contract('POST', '/v1/...'), handler)`. Guards and validation come from the contract; use `assertKhataAccess(authOf(req), id)` for khata ownership.
- **Clean demo DB:** `npm run db:reset` drops the schema, replays migrations and re-seeds. `db:seed` is idempotent (upserts) and also works on an existing DB.
- **Demo logins after seeding:** merchant `+919900000001` (Shree Ganesh Kirana), customer `+919900000002` (Sunita Devi, app login).
- **Seed variety:** besides normal udhaar/repayment history, the seed creates 2 `DISPUTED` rows, 1 unconfirmed `PENDING_CONFIRMATION` draft and 1 reversed pair (`REVERSED` original + linked `ADJUSTMENT` counter). Dates are relative to the day you run the seed so the demo stays fresh; re-running shifts timestamps, so avoid snapshot-testing dates.
- **Voice demo:** `STT_PROVIDER=mock` is offline and deterministic, not speech recognition. UTF-8 fixture text is used as a mock transcript; actual recorded/binary audio gets the sample “Sunita didi, ₹340 udhaar”. To test real microphone audio, choose a provider and put its key in `apps/api/.env`:
  - `STT_PROVIDER=gnani` with your Gnani Vachana key (Prisma v3.0; Hindi, Kannada and English, with numbers written as digits; free plan allows 1 request per second, clips up to 30 s)
  - or `STT_PROVIDER=sarvam` with a Sarvam key

  Set the key as `STT_API_KEY` on the server only, never in the app. Failures and timeouts return a manual-entry fallback.
- **Merchant mobile smoke test:** follow [`docs/manual-tests/issue-8-merchant-app.md`](docs/manual-tests/issue-8-merchant-app.md) for voice review, khata creation, partial repayment, 30-second recording cap and failure/retry checks.
- **Tests:** `npm test` runs the shared unit tests plus API DB tests (CHECK constraints, ADJUSTMENT direction and seed balance reconciliation) against `DATABASE_URL`. DB tests need Postgres up and migrated; they skip only when `DATABASE_URL` is unset.

## Rules
- Read `docs/ARCHITECTURE.md` first. Money is integer paise; never floats.
- One owner per module (`.github/CODEOWNERS`). Need a change in the other person's module? Open an issue or ask; don't edit their internals.
- `packages/shared`, `apps/api/src/lib`, `prisma/schema.prisma` and `docs/API.md` are shared contracts: change them in a small separate PR and get the other person's review.
- Branches: `feat/<issue>-short-name`, `fix/<issue>-...`. Commits: Conventional Commits (`feat(ledger): atomic repayment allocation`).
- PRs reference their issue (`Closes #6`) and include tests. Money-moving code needs retry and concurrency tests.
