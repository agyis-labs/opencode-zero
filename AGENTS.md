# AGENTS.md — Operating Rules for `@agyis-labs/opencode-zero`

This repository is a standalone 4-part OpenCode v2.5.1 plugin for a **$0-first open-model workspace**. All agents (Antigravity and OpenCode) must follow these rules without exception.

## 1. Dual-Platform Git Worktree Rules (`ag/*` and `oc/*`)

- **Antigravity agents** work on branches prefixed with `ag/<scope>` inside isolated git worktrees.
- **OpenCode agents** work on branches prefixed with `oc/<scope>` inside isolated git worktrees.
- Never commit directly to `main` from an exploratory agent session; integrate via reviewed branches/PRs.
- Keep worktrees clean: never commit `.agents/`, `.dirtyroom/`, `dist/`, `node_modules/`, or temporary scratch files.
- See [docs/dual-platform-workflow.md](docs/dual-platform-workflow.md) for the full branch, handoff, and merge protocol.

## 2. Author != Verifier Separation

- No agent may approve or sign off its own changes.
- Every implementation phase or PR must be verified by an independent read-only Reviewer (e.g. Hammer) running the full verification suite:
  ```bash
  bun run typecheck && bun run build && bun test && bun run fitness
  ```
- Reviewers report prioritized defects back to the owning author; reviewers do not edit production files.

## 3. Hermetic Tests & Zero Test Smells

- `bun test` must remain fast (`< 1.0s` for unit/smoke suites) and strictly hermetic.
- Tests must **never** read live user configuration (`~/.config/opencode`, `$HOME`, live API keys, or external network endpoints).
- Zero test smells (SM001/SM002/SM003): no flaky sleeps, no tautological assertions, no shared mutable state across test cases.

## 4. Security, Privacy & Hygiene Invariants

- **Zero personal paths or secrets**: never embed local usernames, home directory paths, tokens, API keys, or personal OAuth credentials in code, tests, docs, or registry files.
- **Zero-Proxy Boundary**: never intercept HTTP traffic, inject local MITM proxies, scrape web-only sessions, or reuse revoked personal CLI OAuth tokens. Use only sanctioned OpenCode v2.5.1 plugin APIs.

## 5. TypeScript & OpenCode v2.5.1 Engineering Invariants

- **Strict TS & Fitness (`bun run fitness`)**:
  - Acyclic import DAG: `src/shared/*` -> `src/rpc/*` -> disjoint `{src/server/*, src/gui/*, src/tui/*}`.
  - `src/shared/*` imports zero `@opencode/plugin` runtime APIs.
  - Zero `: any`, zero `as any`, zero `@ts-ignore`, zero empty `catch {}`.
  - Maximum `800` LOC per source file.
  - Bounded in-memory caches only.
- **4-Part Plugin Exports (`package.json`)**:
  - `.` -> `./src/server/index.ts`
  - `./tui` -> `./src/tui/index.tsx`
  - `./gui-experimental` -> `./dist/gui-experimental.cjs`
  - `./rpc` -> `./src/rpc/contract.ts`
- **GUI Bundle Constraint**:
  - `src/gui/index.tsx` default-exports `Plugin.define({ setup(ctx) { ... } })` **without** an `id` field.
  - `dist/gui-experimental.cjs` may `require(...)` **only** the 14 host-provided externals (plus `electron` and Node builtins).
- **TUI Constraint**:
  - First line of `src/tui/index.tsx` must be `/** @jsxImportSource @opentui/solid */`.
  - Default-exports `Plugin.define({ id: "@agyis-labs/opencode-zero", setup(ctx) { ... } })`.
- **Server & RPC Constraints**:
  - Use `ctx.storage` methods `get`, `set`, `remove`, `scan` (not `delete` or `keys`).
  - `ctx.model.transform((editor) => ...)` must be synchronous.
  - `ModelEditor.default.set(providerID, modelID)` uses `modelID`; `ctx.session.switchModel({ sessionID, model: { id, providerID, variant } })` uses `id`.
  - `Model.Info.cost` is an array of cost tiers; `experimental?.promotion?.factor === 0` flags free promotions.
  - All `ZeroRpc` method schemas must use `Schema.toStandardSchemaV1(...)` (or JSON Schema); event schemas must be object schemas (`type: "object"`); custom error names must not start with `"rpc."`.
