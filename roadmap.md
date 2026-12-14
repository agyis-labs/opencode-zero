# Delivery Roadmap — `@agyis-labs/opencode-zero`

## Phase 0 — Foundation & 4-Part Plugin Skeleton

**Goal**: Establish a verifiable, strictly typed OpenCode v2.5.1 4-part plugin scaffold with frozen `ZeroRpc` contracts, curated seed registries, CI, and architectural fitness checks.

- [x] Repository scaffold (`package.json`, `tsconfig.json`, `vite.config.ts`, MIT `LICENSE`, CI workflow)
- [x] Acyclic TS fitness gate (`scripts/check-fitness.ts`)
- [x] Shared types (`src/shared/types.ts`) & pure catalog normalizer (`src/shared/catalog.ts`)
- [x] Portable `ZeroRpc` contract (`src/rpc/contract.ts`) using `Schema.toStandardSchemaV1`
- [x] Server, GUI (`dist/gui-experimental.cjs`), and TUI skeleton entrypoints
- [x] Curated seed registry (`registry/schema.json`, 21 providers in `registry/providers.json`, 53 families in `registry/families.json`)
- [x] Hermetic smoke test suite (`tests/smoke.test.ts`) and independent Hammer review
- [x] Architecture documentation, dual-platform workflow, and ADR-001 through ADR-005

## Phase 1 — Zero-Bill Policy & Model Transform Engine

**Goal**: Full reactive enforcement of `$0`-first policies against live OpenCode provider catalogs.

- [x] Persist `ZeroPolicy` state in `ctx.storage` (`get`/`set`/`remove`/`scan`) with schema migration guards (`src/server/policy-store.ts`, `tests/policy.test.ts`)
- [x] Complete `ctx.model.transform((editor) => ...)` pipeline for price ceilings (`off`, `0.10`, `0.25`, `0.50`), free promotions (`experimental.promotion.factor === 0`), and billable/broken/discontinued trap filtering, with `includePlanIncluded: false` opt-in default under `Strict $0` (`src/server/index.ts`, `src/shared/catalog.ts`)
- [x] Multi-axis catalog grouping (`family`, `exact_model`, `provider`, `flat`) and sorting (`context_desc`, `context_asc`, `name_asc`, `model_id_asc`, `price_asc`, `release_desc`, `pool_size_desc`) (`src/shared/catalog.ts`, `src/shared/explorer.ts`, `tests/explorer.test.ts`)
- [x] Unit and property tests covering cost-array tiers, promotion overrides, and alias normalization (`tests/policy.test.ts`)

## Phase 2 — Native Sanctioned 429 Failover & Cooldown Ledger

**Goal**: Automatic, proxy-free failover when a $0 endpoint hits HTTP 429 or transient quota exhaustion.

- [x] Bounded in-memory and persisted cooldown ledger (`CooldownEntry`) with deterministic TTL expiry and manual `clearCooldown` (`src/server/failover.ts`, `tests/failover.test.ts`)
- [x] Sanctioned failover selector (`failoverNext`) ranking healthy same-family or equivalent-capability $0 peers (`src/shared/catalog.ts`, `src/server/failover.ts`)
- [x] Native `ctx.session.switchModel({ sessionID, model: { id, providerID, variant } })` integration and `failoverTriggered` RPC events (`src/server/index.ts`, `src/server/rpc-handlers.ts`, `tests/rpc.test.ts`)
- [x] Hermetic failover simulation tests verifying zero-proxy compliance and bounded memory (`tests/failover.test.ts`)

## Phase 3 — Curated ETag Registry Sync & Offline Fallback

**Goal**: Keep provider caveats, trap warnings, and canonical family aliases fresh without ever breaking offline startups.

- [x] Conditional HTTP `GET` sync using `If-None-Match` (`ETag`) and strict `registry/schema.json` validation before swapping live state (`src/server/registry-sync.ts`, `tests/registry-sync.test.ts`)
- [x] Bundled seed fallback (`registry/providers.json` + `registry/families.json`) guaranteeing instant offline boot (`src/server/registry-sync.ts`)
- [x] Provider caveat badges (`privacy_logging`, `non_commercial`, `phone_verification`, `regional_restriction`, `web_only`, `cli_only_403`, `discontinued_free_tier`) surfaced in `listProviders` (`src/server/rpc-handlers.ts`, `registry/providers.json`)
- [x] Hermetic mock-server sync tests (304 Not Modified, 200 valid update, invalid payload rejection, offline fallback) (`tests/registry-sync.test.ts`)

## Phase 4 — Dual-Surface UX Polish & v1.0 Release

**Goal**: Ship cohesive, responsive GUI and TUI experiences backed by the shared `ZeroRpc` contract.

- [x] GUI side panel (grouped family browser, caveat badges, cooldown indicators), composer pill, `/zero` command dialog, and `Settings > Zero` page (`src/gui/`, `tests/gui.test.tsx`)
- [x] TUI `/zero` keymap layer, prompt footer status slot, session panel slot, and router view (`src/tui/`, `tests/tui.test.tsx`)
- [x] End-to-end verification against OpenCode v2.5.1 host externals, interactive Desktop GUI + OpenTUI PTY verification, live daemon Basic-auth smoke checks (`scripts/live-smoke.ts`), 35-provider onboarding guide (`docs/providers.md`) & Setup Wizard tooling, dual-OS CI + tarball manifest checks (`.github/workflows/ci.yml`), and `prepack`/`prepublishOnly` release packaging (`v0.1.0` ready)
