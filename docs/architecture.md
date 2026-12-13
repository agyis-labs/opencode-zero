# Architecture — `@agyis-labs/opencode-zero`

## 1. Overview

`@agyis-labs/opencode-zero` is a standalone, 4-part OpenCode v2.5.1 plugin that turns OpenCode into a **$0-first open-model workspace**. It enforces zero-bill visibility policies, normalizes provider-specific model IDs into canonical open-weight families, surfaces curated provider traps and caveats, and orchestrates sanctioned native HTTP 429 failover without running any local HTTP proxy.

## 2. 4-Part Plugin Architecture

`package.json` exposes four distinct entrypoints aligned with OpenCode v2.5.1's multi-runtime plugin model:

| Export | Target | Runtime | Responsibility |
| :--- | :--- | :--- | :--- |
| `.` | `./src/server/index.ts` | Bun (OpenCode Server) | Policy persistence (`ctx.storage`), synchronous catalog transforms (`ctx.model.transform`), ETag registry sync, cooldown ledger, native session failover, `ZeroRpc` handler registration. |
| `./tui` | `./src/tui/index.tsx` | OpenTUI Solid | Keymap layer (`/zero`), prompt footer status slot, session panel slot, and router view. |
| `./gui-experimental` | `./dist/gui-experimental.cjs` | OpenCode Desktop GUI (SolidJS CJS) | Prebuilt CJS bundle registering draggable side panel, composer pill, `/zero` command dialog, and `Settings > Zero` page. |
| `./rpc` | `./src/rpc/contract.ts` | Shared / Portable | `ZeroRpc` method and event definitions using `Schema.toStandardSchemaV1(...)`. |

## 3. Acyclic Module Dependency DAG

The codebase enforces a strict acyclic import graph verified automatically by `bun run fitness` (`scripts/check-fitness.ts`):

```
          src/shared/*  (zero @opencode/plugin runtime imports)
               │
               ▼
          src/rpc/*     (imports src/shared/*, @opencode/plugin/rpc, effect)
         ┌─────┼─────┐
         ▼     ▼     ▼
   src/server src/gui src/tui   (disjoint runtimes; no cross-imports)
```

- `src/shared/types.ts` and `src/shared/catalog.ts` are pure, framework-agnostic TypeScript modules.
- `src/rpc/contract.ts` defines the wire contract without pulling in server, GUI, or TUI code.
- `src/server/*`, `src/gui/*`, and `src/tui/*` never import from one another; all runtime communication crosses `ZeroRpc`.

## 4. `ZeroRpc` Contract

`ZeroRpc` (`id: "opencode-zero"`) exposes 8 methods and 2 events:

- **Methods**:
  - `getState` — returns current `ZeroPolicy`, active registry metadata, and cooldown summary.
  - `setPolicy` — updates and persists `ZeroPolicy` (`priceCeiling`, `groupBy`, `sortBy`, trap/caveat filters) and triggers `ctx.model.reload()`.
  - `setDefaultModel` — sets the workspace default model via `ModelEditor.default.set(providerID, modelID)`.
  - `listCatalog` — returns normalized, policy-filtered `CatalogEntry` / `CatalogGroup` records.
  - `syncRegistry` — performs conditional ETag sync against the curated registry with offline fallback.
  - `listProviders` — returns curated `ProviderMeta` records with category, status, quota summary, and caveat tags.
  - `clearCooldown` — clears a specific or all active cooldown entries.
  - `failoverNext` — selects the next eligible healthy $0 model and switches the active session via `ctx.session.switchModel`.
- **Events** (object schemas, `type: "object"`):
  - `stateChanged` — broadcast when policy, registry, or cooldown state mutates.
  - `failoverTriggered` — broadcast when a 429 cooldown triggers a sanctioned session model switch.

## 5. OpenCode v2.5.1 Host Constraints

1. **Portable RPC Schemas**: All `ZeroRpc` method input/output/error schemas wrap Effect schemas with `Schema.toStandardSchemaV1(...)` (or plain JSON Schema); raw Effect `Schema` objects fail `PortableValueSchema`. Custom error names never start with `"rpc."`.
2. **GUI Host Externals**: `src/gui/index.tsx` default-exports `Plugin.define({ setup(ctx) { ... } })` **without** an `id` field and is compiled via `@opencode/plugin/gui/vite` into `dist/gui-experimental.cjs`. Every `require(...)` in the compiled bundle must stay strictly within the 14 host-provided externals (plus `electron` and Node builtins).
3. **TUI JSX Pragma**: `src/tui/index.tsx` must begin with `/** @jsxImportSource @opentui/solid */` on line 1 and default-export `Plugin.define({ id: "@agyis-labs/opencode-zero", setup(ctx) { ... } })`.
4. **Server Storage & Model APIs**:
   - `ctx.storage` exposes `get`, `set`, `remove`, and `scan` (never `delete` or `keys`).
   - `ctx.model.transform((editor) => ...)` is synchronous; async work (storage reads, ETag fetches) happens outside the callback and invokes `ctx.model.reload()` when state changes.
   - `Model.Info.cost` is an array of cost tiers; `experimental?.promotion?.factor === 0` indicates an active free promotion.
   - `ModelEditor.default.set(providerID, modelID)` takes `modelID`, whereas `ctx.session.switchModel({ sessionID, model: { id, providerID, variant } })` takes `id`.
5. **Zero-Proxy Boundary**: No local HTTP interceptors, no MITM proxies, and no personal CLI OAuth token scraping. All catalog filtering and failover run exclusively through official OpenCode v2.5.1 plugin hooks.
