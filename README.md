# `@agyis-labs/opencode-zero`

A standalone, **$0-first open-model workspace** plugin for **OpenCode v2.5.1**.

`@agyis-labs/opencode-zero` enforces zero-bill model policies, normalizes fragmented provider catalogs into canonical open-weight model families, warns against billable/broken/discontinued provider traps, and provides sanctioned native HTTP 429 failover across both the OpenCode Desktop GUI and TUI — with zero local proxies and zero credential scraping.

## Features

- **Zero-Bill Policy Engine**: Filters the live OpenCode model catalog via `ctx.model.transform` using configurable price ceilings (`off`, `$0.10`, `$0.25`, `$0.50`), free-promotion detection (`experimental.promotion.factor === 0`), and router trap blocking.
- **Canonical Family Normalization**: Groups models across providers into 53 curated $0 model families (including Gemma 4 31B IT, Nemotron 3 Ultra 550B A55B, Nemotron 3.5 Lightning, DeepSeek, Qwen3, Llama 4, and more) with multi-axis grouping and sorting.
- **Curated Provider Intelligence**: Ships with a schema-validated seed registry of 21 providers covering sanctioned free routers, billable router warnings, free sandboxes, plan-included/unbilled tiers, privacy/regional caveats, and broken/discontinued traps.
- **Sanctioned Native 429 Failover**: Tracks per-provider/model cooldowns and switches sessions to the next eligible $0 peer using native `ctx.session.switchModel` — strictly respecting the zero-proxy boundary.
- **4-Part OpenCode v2.5.1 Plugin**:
  - `.` — Server plugin (`src/server/index.ts`)
  - `./tui` — OpenTUI Solid plugin (`src/tui/index.tsx`)
  - `./gui-experimental` — Prebuilt CJS GUI bundle (`dist/gui-experimental.cjs`)
  - `./rpc` — Portable `ZeroRpc` contract (`src/rpc/contract.ts`)

## Quickstart

### Prerequisites

- [Bun](https://bun.sh) `>= 1.2`
- OpenCode `>= 2.5.1`

### Local Development

```bash
bun install
bun run typecheck
bun run build
bun test
bun run fitness
```

Or run the full verification pipeline in one command:

```bash
bun run verify
```

### Installing in OpenCode

Add `@agyis-labs/opencode-zero` to your OpenCode plugin configuration (see OpenCode v2.5.1 plugin docs), then open the workspace via:

- **GUI**: Side panel, composer pill, `/zero` command dialog, or `Settings > Zero`.
- **TUI**: `/zero` keymap layer, prompt footer status pill, or session panel.

## Documentation

- [Architecture](docs/architecture.md)
- [Delivery Roadmap](roadmap.md)
- [Dual-Platform Workflow (`ag/*` & `oc/*`)](docs/dual-platform-workflow.md)
- [Architecture Decision Records (ADRs)](docs/decisions/README.md)
- [Agent Operating Rules](AGENTS.md)

## License

MIT — Copyright (c) 2026 Agyis Labs Contributors.
