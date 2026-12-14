# `@agyis-labs/opencode-zero`

A standalone, **$0-first open-model workspace** plugin for **OpenCode v2.5.1**.

`@agyis-labs/opencode-zero` enforces zero-bill model policies, normalizes fragmented provider catalogs into canonical open-weight model families, warns against billable/broken/discontinued provider traps, and provides sanctioned native HTTP 429 failover across both the OpenCode Desktop GUI and TUI — with zero local proxies and zero credential scraping.

## Features

- **Zero-Bill Policy Engine (`Strict $0` Default)**: Filters the live OpenCode model catalog via `ctx.model.transform` using configurable price ceilings (`off`, `$0.10`, `$0.25`, `$0.50`), free-promotion detection (`experimental.promotion.factor === 0`), and router trap blocking. Under `Strict $0` defaults, `includePlanIncluded` is `false` (opt-in via GUI/TUI for quota-capped plan tiers such as GitHub Copilot Free).
- **Canonical Family Normalization**: Groups models across providers into 53 curated $0 model families (including Gemma 4 31B IT, Nemotron 3 Ultra 550B A55B, Nemotron 3.5 Lightning, DeepSeek, Qwen3, Llama 4, and more) with multi-axis grouping and sorting.
- **Curated Provider Intelligence**: Ships with a schema-validated seed registry of 35 providers covering sanctioned free routers, billable router warnings, free sandboxes, plan-included/unbilled/local tiers, privacy/regional caveats, and broken/discontinued traps — backed by live connected-status detection in the GUI and TUI Setup Wizards.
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

To run the opt-in live smoke check against a local OpenCode v2.5.1 CLI (`--standalone` with an isolated temporary `OPENCODE_CONFIG`) or a running OpenCode daemon (`--daemon`, which automatically discovers the server URL and Basic auth credentials from `$XDG_STATE_HOME/opencode/service.json`, falling back to `$XDG_CONFIG_HOME/opencode/service.json`):

```bash
bun run live-smoke
bun run live-smoke -- --daemon
bun run live-smoke -- --daemon --server http://127.0.0.1:4096 --service-file /path/to/service.json
OPENCODE_SERVER_PASSWORD="<password>" bun run live-smoke -- --daemon --server http://127.0.0.1:4096
```

### Installing in OpenCode

#### Recommended (OpenCode v2.5.1): Local Checkout

Clone and build the GUI bundle first, then register the checkout path in your `opencode.json` `"plugins"` array:

```bash
git clone https://github.com/agyis-labs/opencode-zero.git
cd opencode-zero
bun install && bun run build
```

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "/path/to/opencode-zero"
  ]
}
```

#### npm Registry (Once Published)

Once `@agyis-labs/opencode-zero` is published to npm (the published tarball bundles the prebuilt `dist/gui-experimental.cjs` artifact), install directly with the OpenCode CLI:

```bash
opencode plugin add @agyis-labs/opencode-zero
```

> **OpenCode v2.5.1 Compatibility Note**: `opencode plugin add github:agyis-labs/opencode-zero` currently fails on OpenCode v2.5.1 with `NpmInstallFailedError: git dep preparation failed` because v2.5.1 sets `npmBin` to `/usr/bin/opencode` when preparing a git repository that defines a `build` script, and `dist/` is gitignored. Use a built local checkout above (or the published npm package) on v2.5.1.

Once loaded, open the workspace via:

- **GUI**: Side panel, composer pill, `/zero` command dialog, or `Settings > Zero`.
- **TUI**: `/zero` keymap layer, prompt footer status pill, or session panel.
- **Plan-Included Opt-In**: GitHub Copilot Free (`github-copilot/*`) and other `plan_included` tiers are hidden by default under `Strict $0` (`includePlanIncluded: false`) and can be toggled on in **Settings > Zero** or the TUI `/zero` Setup Wizard. (`github-copilot/auto` remains classified as a billable router and blocked under `Strict $0`.)

## Documentation

- [Free & Unbilled Provider Onboarding Guide](docs/providers.md)
- [Architecture](docs/architecture.md)
- [Delivery Roadmap](roadmap.md)
- [Dual-Platform Workflow (`ag/*` & `oc/*`)](docs/dual-platform-workflow.md)
- [Architecture Decision Records (ADRs)](docs/decisions/README.md)
- [Agent Operating Rules](AGENTS.md)

## License

MIT — Copyright (c) 2026 Agyis Labs Contributors.
