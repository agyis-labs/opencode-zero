# Architecture Decision Records (ADRs)

This directory tracks key architectural decisions for `@agyis-labs/opencode-zero`.

| ADR | Title | Status | Summary |
| :--- | :--- | :--- | :--- |
| [ADR-001](ADR-001.md) | Standalone 4-Part Plugin Architecture | Accepted | Package server, TUI, prebuilt CJS GUI, and portable RPC contract as one OpenCode v2.5.1 plugin. |
| [ADR-002](ADR-002.md) | Zero-Bill Policy & Model Transform Engine | Accepted | Enforce `$0`-first visibility, price ceilings, and promotion detection synchronously via `ctx.model.transform`. |
| [ADR-003](ADR-003.md) | Portable ZeroRpc & Acyclic TS Fitness | Accepted | Wrap all RPC schemas with `Schema.toStandardSchemaV1` and enforce an acyclic DAG + TS invariants in CI. |
| [ADR-004](ADR-004.md) | Native Sanctioned 429 Failover & Zero-Proxy Boundary | Accepted | Handle HTTP 429 failover natively via `ctx.session.switchModel` and bounded cooldowns with zero local proxies. |
| [ADR-005](ADR-005.md) | Curated ETag Registry & Offline Fallback | Accepted | Ship schema-validated seed registries with conditional ETag refresh and instant offline fallback. |
