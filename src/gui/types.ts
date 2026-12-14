import type {
  ComposerPillRow,
  ComposerPillTone,
  ComposerPillView,
  Context,
  TitlebarItem,
} from "@opencode/plugin/gui";
import {
  DEFAULT_ZERO_POLICY,
  type CatalogEntry,
  type CaveatTag,
  type ExplorerFacets,
  type GroupByAxis,
  type ModelTier,
  type PriceCeiling,
  type ProviderCategory,
  type ProviderMeta,
  type SortAxis,
  type ZeroDefaultModel,
  type ZeroState,
} from "../shared/types.ts";

export type GuiUi = Context["ui"];

export type SidePanelTabId = "explorer" | "pools" | "wizard";

export const INITIAL_ZERO_STATE: ZeroState = {
  policy: DEFAULT_ZERO_POLICY,
  registryVersion: "0.0.0",
  registrySource: "embedded",
  registryUpdatedAt: "",
  totalModels: 0,
  visibleModels: 0,
  activeCooldowns: [],
  recentFailovers: [],
};

export const PRICE_CEILING_OPTIONS: ReadonlyArray<{
  readonly value: PriceCeiling;
  readonly label: string;
}> = [
  { value: "off", label: "$0 strictly (off)" },
  { value: "0.10", label: "<= $0.10 / 1M tokens" },
  { value: "0.25", label: "<= $0.25 / 1M tokens" },
  { value: "0.50", label: "<= $0.50 / 1M tokens" },
];

export const GROUP_BY_OPTIONS: ReadonlyArray<{
  readonly value: GroupByAxis;
  readonly label: string;
}> = [
  { value: "family", label: "Model family" },
  { value: "exact_model", label: "Exact model" },
  { value: "provider", label: "Provider" },
  { value: "flat", label: "Flat list" },
];

export const SORT_BY_OPTIONS: ReadonlyArray<{
  readonly value: SortAxis;
  readonly label: string;
}> = [
  { value: "context_desc", label: "Context window (largest)" },
  { value: "context_asc", label: "Context window (smallest)" },
  { value: "name_asc", label: "Name (A-Z)" },
  { value: "model_id_asc", label: "Model ID (A-Z)" },
  { value: "price_asc", label: "Price (lowest)" },
  { value: "release_desc", label: "Release date (newest)" },
  { value: "pool_size_desc", label: "Pool size (largest)" },
];

export interface FacetToggleSpec {
  readonly key: keyof ExplorerFacets;
  readonly label: string;
}

export const EXPLORER_FACET_SPECS: readonly FacetToggleSpec[] = [
  { key: "tools", label: "Tools" },
  { key: "vision", label: "Vision" },
  { key: "reasoning", label: "Reasoning" },
  { key: "minContext256k", label: ">= 256K" },
  { key: "minContext1m", label: ">= 1M" },
  { key: "zeroOnly", label: "Zero Only" },
  { key: "includeSandboxes", label: "Include Sandboxes" },
  { key: "includeCaveats", label: "Include Caveats" },
  { key: "maxCost010", label: "<= $0.10/1M" },
];

export const DEFAULT_EXPLORER_FACETS: ExplorerFacets = {
  includeSandboxes: true,
  includeCaveats: true,
};

export function toggleExplorerFacet(
  current: ExplorerFacets,
  key: keyof ExplorerFacets,
): ExplorerFacets {
  const isActive = current[key] === true;
  if (key === "includeSandboxes" || key === "includeCaveats") {
    return {
      ...current,
      [key]: !isActive,
    };
  }
  if (isActive) {
    const next: Record<string, boolean | undefined> = { ...current };
    delete next[key];
    return next as ExplorerFacets;
  }
  return {
    ...current,
    [key]: true,
  };
}

export function formatDefaultModel(state: ZeroState): string {
  if (state.defaultModel === undefined) {
    return "Not set";
  }
  const suffix =
    state.defaultModel.variant !== undefined ? ` (${state.defaultModel.variant})` : "";
  return `${state.defaultModel.providerID}/${state.defaultModel.modelID}${suffix}`;
}

export function formatContextWindow(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) {
    return "n/a";
  }
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return Number.isInteger(m) ? `${m}M` : `${m.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}K`;
  }
  return String(tokens);
}

export function formatEffectiveCost(costPerMillion: number): string {
  if (!Number.isFinite(costPerMillion) || costPerMillion <= 0) {
    return "$0";
  }
  return `$${costPerMillion.toFixed(2)}/1M`;
}

export function formatTierLabel(tier: ModelTier): string {
  switch (tier) {
    case "free":
      return "$0 Free";
    case "promo_free":
      return "Promo $0";
    case "plan_included":
      return "Plan-Included";
    case "unbilled":
      return "Unbilled";
    case "low_cost":
      return "Low-Cost";
    case "paid":
      return "Paid";
    case "broken":
      return "Broken Trap";
  }
}

export function formatProviderCategoryLabel(category: ProviderCategory): string {
  switch (category) {
    case "free_router":
      return "Free Router";
    case "billable_router":
      return "Billable Router";
    case "free_sandbox":
      return "Free Sandbox";
    case "plan_included":
      return "Plan-Included";
    case "unbilled":
      return "Unbilled / Local";
    case "broken_trap":
      return "Broken Trap";
    case "discontinued_trap":
      return "Discontinued Trap";
  }
}

export function formatCaveatLabel(caveat: CaveatTag | string): string {
  switch (caveat) {
    case "privacy_logging":
      return "Privacy Logging";
    case "non_commercial":
      return "Non-Commercial";
    case "phone_verification":
      return "Phone Required";
    case "regional_restriction":
      return "Regional Caveat";
    case "web_only":
      return "Web Only";
    case "cli_only_403":
      return "CLI Only (403)";
    case "rate_limited":
      return "Rate Limited";
    case "billable_routing":
      return "Billable Routing";
    case "plan_quota":
      return "Plan Quota";
    case "discontinued_free_tier":
      return "Free Tier Ended";
    case "oauth_revoked":
      return "OAuth Revoked";
    case "terms_restriction":
      return "Terms Restriction";
    default:
      return caveat;
  }
}

export function isTrapProvider(provider: ProviderMeta): boolean {
  return (
    provider.category === "broken_trap" ||
    provider.category === "discontinued_trap" ||
    provider.status === "broken" ||
    provider.status === "discontinued"
  );
}

export function formatCooldownRemaining(expiresAt: number, now: number = Date.now()): string {
  const remainingMs = expiresAt - now;
  if (remainingMs <= 0) {
    return "expired";
  }
  const seconds = Math.ceil(remainingMs / 1000);
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.ceil(seconds / 60);
  return `${minutes}m`;
}

export interface ComposerPillInput {
  readonly state: ZeroState;
  readonly activeModel?: ZeroDefaultModel | undefined;
  readonly activeEntry?: CatalogEntry | undefined;
  readonly onOpenDialog: () => void;
  readonly onTogglePolicy: () => void;
  readonly onOpenSidePanel?: (() => void) | undefined;
  readonly onSyncRegistry: () => void;
  readonly onOpenSettings: () => void;
  readonly onFailoverNext?: (() => void) | undefined;
  readonly onClearCooldowns?: (() => void) | undefined;
}

export function buildTitlebarItemView(
  state: ZeroState,
  busy: boolean,
  onOpenDialog: () => void,
): TitlebarItem {
  const cooldownCount = state.activeCooldowns.length;
  const cdPart = cooldownCount > 0 ? ` · ${cooldownCount} cd` : "";
  const prefix = state.policy.enabled ? "$0" : "Zero Off";
  const statusText = state.policy.enabled ? "$0 Filter Active" : "$0 Filter Off";
  return {
    id: "zero-status",
    label: `${prefix} · ${state.visibleModels}/${state.totalModels}${cdPart}`,
    title: `OpenCode Zero (${statusText}) — ${state.visibleModels}/${state.totalModels} models`,
    icon: "models",
    busy,
    pressed: state.policy.enabled,
    run: onOpenDialog,
  };
}

export function buildComposerPillView(input: ComposerPillInput): ComposerPillView {
  const { state, activeEntry } = input;
  const cooldownCount = state.activeCooldowns.length;
  const policyEnabled = state.policy.enabled;

  const tierPart =
    activeEntry !== undefined
      ? formatTierLabel(activeEntry.tier)
      : policyEnabled
        ? "$0"
        : "Zero Off";
  const contextPart =
    activeEntry !== undefined && activeEntry.contextLimit > 0
      ? ` · ${formatContextWindow(activeEntry.contextLimit)}`
      : ` · ${state.visibleModels} models`;
  const cooldownPart = cooldownCount > 0 ? ` · ${cooldownCount} cd` : "";
  const label = `${tierPart}${contextPart}${cooldownPart}`;

  const tone: ComposerPillTone | undefined =
    cooldownCount > 0 ? "warning" : policyEnabled ? "success" : undefined;

  const rows: ComposerPillRow[] = [
    {
      id: "open-dialog",
      label: "Open Zero Picker (/zero)",
      icon: "sliders",
      detail: `${state.visibleModels}/${state.totalModels}`,
      run: input.onOpenDialog,
    },
    {
      id: "toggle-policy",
      label: policyEnabled ? "Disable $0 Filter" : "Enable $0 Filter",
      icon: "shield",
      run: input.onTogglePolicy,
    },
  ];

  if (input.onOpenSidePanel !== undefined) {
    rows.push({
      id: "open-panel",
      label: "Open Explorer Side Panel",
      icon: "models",
      run: input.onOpenSidePanel,
    });
  }

  if (input.onFailoverNext !== undefined) {
    rows.push({
      id: "failover-next",
      label: "Failover to Healthy Sibling",
      icon: "repeat",
      ...(cooldownCount > 0 ? { tone: "warning" as const } : {}),
      run: input.onFailoverNext,
    });
  }

  if (cooldownCount > 0 && input.onClearCooldowns !== undefined) {
    rows.push({
      id: "clear-cooldowns",
      label: "Clear Active Cooldowns",
      icon: "reset",
      tone: "warning",
      detail: `${cooldownCount}`,
      run: input.onClearCooldowns,
    });
  }

  rows.push(
    {
      id: "open-settings",
      label: "Zero Policy Settings",
      icon: "settings-gear",
      run: input.onOpenSettings,
    },
    {
      id: "sync-registry",
      label: "Sync Curated Registry",
      icon: "refresh",
      detail: `v${state.registryVersion}`,
      run: input.onSyncRegistry,
    },
  );

  return {
    label,
    icon: "models",
    ...(tone !== undefined ? { tone } : {}),
    title: "OpenCode Zero Workspace",
    rows,
  };
}
