# SELVANTA — Testing Strategy

## Tooling

- **API unit & integration tests:** Vitest + Supertest (`services/api/tests/`)
- **Static verification:** TypeScript (`pnpm typecheck`), ESLint (`pnpm lint`), Prettier (`pnpm format:check`)
- **Build verification:** Full monorepo build (`pnpm build`)

## Sprint 1 Required Test Coverage

- Health endpoint and error envelope tests (included in foundation scaffold).
- Firebase token verification and invalid/missing token rejection tests.
- User profile sync and duplicate protection tests.
- Store creation and automatic `OWNER` membership assignment tests.
- Cross-store unauthorized access denial (`403`) tests.
