# Working on Udhaar se Udaan

## Setup
```bash
nvm use                       # Node 20
cp .env.example apps/api/.env
npm install
npm run db:up                 # Postgres in Docker
npx -w apps/api prisma migrate dev
npm run db:seed -w apps/api
npm run api:dev               # http://localhost:4000/health
npm run mobile:dev            # Expo
```

## Rules
- Read `docs/ARCHITECTURE.md` first. Money is integer paise; never floats.
- One owner per module (`.github/CODEOWNERS`). Need a change in the other person's module? Open an issue or ask; don't edit their internals.
- `packages/shared`, `apps/api/src/lib`, `prisma/schema.prisma` and `docs/API.md` are shared contracts: change them in a small separate PR and get the other person's review.
- Branches: `feat/<issue>-short-name`, `fix/<issue>-...`. Commits: Conventional Commits (`feat(ledger): atomic repayment allocation`).
- PRs reference their issue (`Closes #6`) and include tests. Money-moving code needs retry and concurrency tests.
