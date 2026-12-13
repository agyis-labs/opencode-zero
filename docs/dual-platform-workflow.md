# Dual-Platform Workflow (`ag/*` & `oc/*`)

`@agyis-labs/opencode-zero` is developed concurrently across two agent platforms — **Antigravity (`ag/*`)** and **OpenCode (`oc/*`)** — using isolated git worktrees so parallel engineering streams never collide on shared working directories.

## 1. Branch & Worktree Naming

| Platform | Branch Prefix | Example Branch | Recommended Worktree Path |
| :--- | :--- | :--- | :--- |
| Antigravity | `ag/` | `ag/phase-1-policy-engine` | `../opencode-zero-ag-policy` |
| OpenCode | `oc/` | `oc/phase-2-failover-tui` | `../opencode-zero-oc-failover` |

Create a dedicated worktree before starting a new slice:

```bash
git worktree add ../opencode-zero-ag-<scope> -b ag/<scope> main
```

Remove the worktree once the branch is merged and cleaned up:

```bash
git worktree remove ../opencode-zero-ag-<scope>
git branch -d ag/<scope>
```

## 2. File Ownership & Contract-First Handoffs

1. **Freeze Shared Contracts First**: Changes to `src/shared/types.ts`, `src/rpc/contract.ts`, or `registry/schema.json` land before downstream server, GUI, or TUI slices depend on them.
2. **Disjoint Ownership**: Within a sprint or swarm, each builder owns a disjoint set of files (`scaffold`, `core-rpc`, `ui-shells`, `docs-reg`) to eliminate merge conflicts.
3. **No Cross-Platform State Leakage**: Never commit `.agents/`, `.dirtyroom/`, editor caches, personal absolute paths, or local `~/.config/opencode` state.

## 3. Verification & Author != Verifier Gate

Every branch must pass the full local verification suite before review:

```bash
bun run typecheck && bun run build && bun test && bun run fitness
```

- **Author != Verifier**: The agent or contributor who authored a change never approves it. An independent read-only Reviewer verifies:
  1. All four verification commands pass hermetically (`bun test` < 1.0s, zero live home-directory or network reads).
  2. `dist/gui-experimental.cjs` requires only the 14 OpenCode v2.5.1 host-provided externals (plus `electron` / Node builtins).
  3. Zero `: any`, zero `as any`, zero `@ts-ignore`, zero empty `catch {}`, `<= 800` LOC per source file, acyclic DAG, and zero personal paths or secrets.
- Defects are reported back to the owning author; the reviewer re-verifies after fixes land.

## 4. Merging to `main`

- Rebase or merge `main` into the `ag/*` or `oc/*` branch before final verification.
- Squash or fast-forward merge only after CI (`.github/workflows/ci.yml`) and the independent Reviewer both report PASS.
