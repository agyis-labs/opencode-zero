# Free & Unbilled Provider Onboarding Guide (OpenCode v2.5.1)

`@agyis-labs/opencode-zero` ships with a curated, schema-validated registry of **35 providers** and enforces **Strict `$0`** defaults so connecting a multi-tier gateway never accidentally exposes paid models.

> **Zero-Proxy & Privacy Guarantee**: `@agyis-labs/opencode-zero` never intercepts HTTP traffic, scrapes web sessions, or reuses revoked personal CLI OAuth tokens. All providers below connect through sanctioned OpenCode v2.5.1 `/connect` (`opencode auth login`), environment variables, or local OpenAI-compatible `opencode.json` configuration.

---

## Quickstart: Connecting `$0` Providers in OpenCode

1. **Via OpenCode CLI / TUI**:
   - Run `opencode auth login` in your terminal, or `/connect` inside OpenCode TUI.
   - Inside OpenCode Zero TUI: run `/zero-setup` to see live **Connected vs. Not Connected** status and top unconfigured `$0` recommendations, then press `c` (or run `/zero-connect`) to launch `/connect`.
2. **Via OpenCode Desktop GUI**:
   - Open the **Zero Explorer** side panel (`/zero-panel` or the `+` session panel menu) and select the **Setup Wizard** tab.
   - Filter by **Beginner `$0`**, **Not Connected**, **Connected**, **Sandboxes**, or **Traps & Warnings**.
   - Click **Connect in OpenCode** to open the native provider connection dialog, **Copy Setup** to copy a ready-to-use `opencode auth login` command or `opencode.json` block, or **Signup / Docs** to open the provider's API key page.

---

## Tier 1 — Zero-Card `$0` Catalogs & Free Routers

These gateways expose `$0` open-weight models (and `:free` auto-routers) with no billing fallback under Strict `$0`. Mixed gateways that also carry paid models are automatically filtered so only `$0` routes remain visible.

| Provider | OpenCode `/connect` ID | Env Var(s) | Free Quota / Notes | Caveats |
| :--- | :--- | :--- | :--- | :--- |
| **OpenCode Console** | `opencode` | `OPENCODE_API_KEY` (or OAuth) | First-party free & promotional hosted endpoints | `privacy_logging`, `terms_restriction`, `rate_limited` |
| **OpenRouter Free** | `openrouter` | `OPENROUTER_API_KEY` | `:free` routes & `openrouter/free` auto-router; daily cap varies by account | `rate_limited`, `privacy_logging` |
| **Kilo Gateway** | `kilo` | `KILO_API_KEY` | `kilo-auto/free` and `kilo/openrouter/free` routes | `rate_limited` |
| **OrcaRouter Free** | `orcarouter` | `ORCAROUTER_API_KEY` | Community `$0` open-weight routes | `rate_limited` |
| **InferX** | `inferx` | `INFERX_API_KEY` | 9 `$0` open-weight families with tool calling (no card) | `rate_limited` |
| **AMD Token Lab** | `amd-tokenlab` | `AMD_TOKENLAB_API_KEY` | 7 `$0` families, 30-day dev trial credits (no card, no phone) | `rate_limited` |
| **Requesty** | `requesty` | `REQUESTY_API_KEY` | 200 RPD free across 4 `$0` families, EU residency (no card) | `rate_limited` |
| **Kenari** | `kenari` | `KENARI_API_KEY` | ~50 RPD free across 5 `$0` families (no card) | `rate_limited` |
| **Token Harbor** | `tokenharbor` | `TOKENHARBOR_API_KEY` | 4 `$0` `:free` families (no card) | `rate_limited` |
| **InferAll** | `inferall` | `INFERALL_API_KEY` | 25–50 RPD across 3 `$0` Nemotron families (no card) | `rate_limited` |
| **UnoRouter** | `unorouter` | `UNOROUTER_API_KEY` | Fair-use free limits across 3 `$0` families (no card) | `rate_limited` |
| **TokenRouter** | `tokenrouter` | `TOKENROUTER_API_KEY` | Shared public free pool covering 1 `$0` family (no card) | `rate_limited` |
| **Vercel AI Gateway** | `vercel` | `AI_GATEWAY_API_KEY` | 7 `$0` upstream pass-through families at 0% gateway markup | `rate_limited` |
| **AIHubMix** | `aihubmix` | `AIHUBMIX_API_KEY` | 15 `$0` families (10 free trial calls; $1 top-up unlocks ~100 RPD / 10 RPM / 1M TPD) | `rate_limited` |

---

## Tier 2 — Free Developer Sandboxes & Unbilled Tiers

High-speed developer sandboxes and unbilled evaluation keys with explicit privacy, non-commercial, rate-limit, or regional caveats surfaced as badges in OpenCode Zero.

| Provider | OpenCode `/connect` ID | Env Var(s) | Free Quota | Caveat Badges |
| :--- | :--- | :--- | :--- | :--- |
| **Cerebras** | `cerebras` | `CEREBRAS_API_KEY` | 1M tokens/day (TPD) free developer tier | `rate_limited` |
| **Cloudflare Workers AI** | `cloudflare-workers-ai` | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | 10,000 Neurons/day free tier | `rate_limited` |
| **Google AI Studio** | `google` | `GOOGLE_GENERATIVE_AI_API_KEY` / `GEMINI_API_KEY` | Unbilled RPM/RPD developer tier (billing disabled by default) | `privacy_logging`, `non_commercial`, `rate_limited` |
| **Cohere Trial** | `cohere` | `COHERE_API_KEY` | Trial key RPM / monthly call cap | `privacy_logging`, `non_commercial`, `rate_limited` |
| **NVIDIA NIM** | `nvidia` | `NVIDIA_API_KEY` | Free developer credits & RPM-limited NIM endpoints | `phone_verification`, `regional_restriction`, `rate_limited` |
| **Groq** | `groq` | `GROQ_API_KEY` | Low-latency LPU free RPM/RPD/TPD developer tier | `rate_limited`, `regional_restriction`, `phone_verification` |
| **SambaNova Cloud** | `sambanova` | `SAMBANOVA_API_KEY` | High-throughput free developer RPM/RPD tier | `rate_limited` |

> **Tip**: To hide providers with prompt-logging or regional/non-commercial caveats automatically, enable **Hide Privacy & Policy Caveats** (`hidePrivacyCaveats: true`) in **Settings > Zero** or via the TUI `/zero` command palette.

---

## Tier 3 — Plan-Included Opt-In (`GitHub Copilot Free`)

Quota-capped subscription tiers such as **GitHub Copilot Free** (`github-copilot/*`) are classified as `plan_included` and **hidden by default** under Strict `$0` (`includePlanIncluded: false`).

1. Authenticate via `opencode auth login` (select **GitHub Copilot** OAuth).
2. Enable **Include Plan-Included** in **Settings > Zero** (Desktop GUI) or via the TUI `/zero-setup` / `Ctrl+P` policy controls.
3. **Billable Guard**: `github-copilot/auto` remains classified as a `billable_router` and stays blocked under Strict `$0` so automatic routing cannot burn paid premium request multipliers.

---

## Tier 4 — Local `$0` Runtimes (Ollama, LM Studio, vLLM)

Local OpenAI-compatible servers incur zero token charges and have zero privacy caveats. Register them in your `opencode.json` using OpenCode v2.5.1's `providers.<id>` block with `@opencode/ai/providers/openai-compatible`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "providers": {
    "ollama": {
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "http://127.0.0.1:11434/v1"
      }
    },
    "lmstudio": {
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "http://127.0.0.1:1234/v1"
      }
    },
    "vllm-local": {
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "http://127.0.0.1:8000/v1"
      }
    }
  }
}
```

> **Note on `ollama-cloud`**: Only local Ollama (`http://127.0.0.1:11434/v1`) is `$0` unbilled. Hosted `ollama-cloud` endpoints are paid/prepaid and are not treated as free local inference.

---

## Traps & Discontinued Tiers Guarded by Default

OpenCode Zero automatically hides or flags the following known traps under Strict `$0`:

- **Billable Auto-Routers (`billable_router`)**:
  - `openrouter/auto` — may route to paid upstream models (use `openrouter/free` or `:free` models instead).
  - `github-copilot/auto` — may consume paid Copilot premium request multipliers.
  - `fusion`, `pareto-code` — usage-billed coding routers.
- **Broken Headless/API Traps (`broken_trap`)**:
  - `zenmux` (`web_only`) — free tier is web-UI only and fails in headless API sessions.
  - `commandcode` / `commandcode-go` (`cli_only_403`) — returns HTTP `403 upgrade_required` outside its proprietary CLI.
- **Discontinued Free Tiers & Revoked OAuth (`discontinued_trap`)**:
  - `huggingface` (`huggingface-inference`) — legacy free serverless API retired (HTTP 402 metered credits required).
  - `mistral` (`mistral-la-plateforme`) — unrestricted free Experiment tier retired/gated (HTTP 402 / phone verification).
  - `github-models` — free prototype tier deprecated in favor of billed Azure/Copilot quotas.
  - `qwen-code-oauth` and `gemini-cli-oauth` (`oauth_revoked`) — personal CLI OAuth token reuse is revoked/unsupported; use sanctioned API keys (such as Google AI Studio) instead.
