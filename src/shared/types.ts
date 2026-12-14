export type PriceCeiling = "off" | "0.10" | "0.25" | "0.50";

export type GroupByAxis = "family" | "exact_model" | "provider" | "flat";

export type SortAxis =
  | "context_desc"
  | "context_asc"
  | "name_asc"
  | "model_id_asc"
  | "price_asc"
  | "release_desc"
  | "pool_size_desc";

export type ModelTier =
  | "free"
  | "promo_free"
  | "plan_included"
  | "unbilled"
  | "low_cost"
  | "paid"
  | "broken";

export type ProviderCategory =
  | "free_router"
  | "billable_router"
  | "free_sandbox"
  | "plan_included"
  | "unbilled"
  | "broken_trap"
  | "discontinued_trap";

export type ProviderStatus = "active" | "caveated" | "billable" | "broken" | "discontinued";

export type ProviderAuthMethod = "builtin_connect" | "oauth" | "local" | "custom_config";

export type CaveatTag =
  | "privacy_logging"
  | "non_commercial"
  | "phone_verification"
  | "regional_restriction"
  | "web_only"
  | "cli_only_403"
  | "rate_limited"
  | "billable_routing"
  | "plan_quota"
  | "discontinued_free_tier"
  | "oauth_revoked"
  | "terms_restriction";

export type CapabilityTag =
  | "chat"
  | "code"
  | "reasoning"
  | "vision"
  | "tool_use"
  | "long_context"
  | "multilingual"
  | "fast"
  | "moe"
  | "open_weights";

export type RegistrySource = "embedded" | "remote" | "cache";

export type FailoverAction = "switch_model" | "rotate_credential";

export type ExplorerFacetTag =
  | "tools"
  | "vision"
  | "reasoning"
  | "context_256k"
  | "context_1m"
  | "zero_only"
  | "include_sandboxes"
  | "include_caveats"
  | "max_0_10";

export interface ExplorerFacets {
  readonly tools?: boolean | undefined;
  readonly vision?: boolean | undefined;
  readonly reasoning?: boolean | undefined;
  readonly minContext256k?: boolean | undefined;
  readonly minContext1m?: boolean | undefined;
  readonly zeroOnly?: boolean | undefined;
  readonly includeSandboxes?: boolean | undefined;
  readonly includeCaveats?: boolean | undefined;
  readonly maxCost010?: boolean | undefined;
}

export interface ModelCostTier {
  readonly input: number;
  readonly output: number;
  readonly cache?: {
    readonly read: number;
    readonly write: number;
  } | undefined;
  readonly tier?: {
    readonly type: "context";
    readonly size: number;
  } | undefined;
  readonly contextOver?: number | undefined;
}

export interface RawModelPromotion {
  readonly factor?: number | undefined;
  readonly until?: string | undefined;
}

export interface RawModelExperimental {
  readonly promotion?: RawModelPromotion | undefined;
}

export interface RawModelInput {
  readonly id: string;
  readonly providerID: string;
  readonly name?: string | undefined;
  readonly family?: string | undefined;
  readonly releaseDate?: string | undefined;
  readonly contextLimit?: number | undefined;
  readonly outputLimit?: number | undefined;
  readonly cost?: readonly ModelCostTier[] | undefined;
  readonly experimental?: RawModelExperimental | undefined;
  readonly capabilities?: readonly string[] | undefined;
  readonly supportsTools?: boolean | undefined;
  readonly supportsVision?: boolean | undefined;
  readonly supportsReasoning?: boolean | undefined;
  readonly variants?: readonly string[] | undefined;
  readonly status?: string | undefined;
}

export interface ZeroPolicy {
  readonly enabled: boolean;
  readonly hideBillable: boolean;
  readonly includeFreePromos: boolean;
  readonly includeFreeSandboxes: boolean;
  readonly includePlanIncluded: boolean;
  readonly includeUnbilled: boolean;
  readonly requireTools: boolean;
  readonly hideBrokenTraps: boolean;
  readonly hideDiscontinued: boolean;
  readonly hidePrivacyCaveats: boolean;
  readonly offlineMode: boolean;
  readonly priceCeiling: PriceCeiling;
  readonly groupBy: GroupByAxis;
  readonly sortBy: SortAxis;
  readonly autoFailoverOn429: boolean;
  readonly pinnedModels: readonly string[];
  readonly blockedProviders: readonly string[];
}

export const DEFAULT_ZERO_POLICY: ZeroPolicy = {
  enabled: true,
  hideBillable: true,
  includeFreePromos: true,
  includeFreeSandboxes: true,
  includePlanIncluded: false,
  includeUnbilled: true,
  requireTools: true,
  hideBrokenTraps: true,
  hideDiscontinued: true,
  hidePrivacyCaveats: false,
  offlineMode: false,
  priceCeiling: "off",
  groupBy: "family",
  sortBy: "context_desc",
  autoFailoverOn429: true,
  pinnedModels: [],
  blockedProviders: [],
};

export interface CatalogEntry {
  readonly key: string;
  readonly providerID: string;
  readonly modelID: string;
  readonly name: string;
  readonly familyID: string;
  readonly tier: ModelTier;
  readonly isFreePromotion: boolean;
  readonly inputCostPerMillion: number;
  readonly outputCostPerMillion: number;
  readonly effectiveCostPerMillion: number;
  readonly contextLimit: number;
  readonly outputLimit: number;
  readonly releaseDate?: string | undefined;
  readonly capabilities: readonly string[];
  readonly supportsTools?: boolean | undefined;
  readonly providerCategory?: ProviderCategory | undefined;
  readonly badges?: readonly string[] | undefined;
  readonly variants: readonly string[];
  readonly visible: boolean;
  readonly visibilityReason: string;
  readonly inCooldown: boolean;
  readonly cooldownUntil?: number | undefined;
  readonly caveats: readonly string[];
}

export interface CatalogGroup {
  readonly id: string;
  readonly label: string;
  readonly axis: GroupByAxis;
  readonly poolSize: number;
  readonly bestContextLimit: number;
  readonly lowestEffectiveCost: number;
  readonly entries: readonly CatalogEntry[];
}

export interface ProviderMeta {
  readonly id: string;
  readonly name: string;
  readonly category: ProviderCategory;
  readonly status: ProviderStatus;
  readonly zeroEligible: boolean;
  readonly billableRisk: boolean;
  readonly aliases: readonly string[];
  readonly quotaSummary?: string | undefined;
  readonly caveats: readonly CaveatTag[];
  readonly docsUrl?: string | undefined;
  readonly notes: string;
  readonly opencodeProviderId?: string | undefined;
  readonly authMethod?: ProviderAuthMethod | undefined;
  readonly envVars?: readonly string[] | undefined;
  readonly noCardRequired?: boolean | undefined;
  readonly signupUrl?: string | undefined;
  readonly configured?: boolean | undefined;
  readonly visibleModelCount?: number | undefined;
  readonly totalModelCount?: number | undefined;
}

export interface FamilyMeta {
  readonly id: string;
  readonly displayName: string;
  readonly vendor: string;
  readonly aliases: readonly string[];
  readonly capabilities: readonly CapabilityTag[];
  readonly contextWindow: number;
  readonly releaseDate?: string | undefined;
  readonly openWeights: boolean;
}

export interface RegistryData {
  readonly schemaVersion: string;
  readonly updatedAt: string;
  readonly etag?: string | undefined;
  readonly source: RegistrySource;
  readonly providers: readonly ProviderMeta[];
  readonly families: readonly FamilyMeta[];
}

export interface CooldownEntry {
  readonly key: string;
  readonly providerID: string;
  readonly modelID: string;
  readonly reason: string;
  readonly statusCode?: number | undefined;
  readonly startedAt: number;
  readonly expiresAt: number;
  readonly hitCount: number;
}

export interface FailoverEvent {
  readonly id: string;
  readonly timestamp: number;
  readonly sessionID?: string | undefined;
  readonly fromProviderID: string;
  readonly fromModelID: string;
  readonly toProviderID: string;
  readonly toModelID: string;
  readonly reason: string;
  readonly statusCode?: number | undefined;
  readonly familyID: string;
  readonly action?: FailoverAction | undefined;
  readonly credentialID?: string | undefined;
}

export interface ZeroDefaultModel {
  readonly providerID: string;
  readonly modelID: string;
  readonly variant?: string | undefined;
}

export interface ZeroPluginOptions {
  readonly policy?: Partial<ZeroPolicy> | undefined;
  readonly defaultModel?: ZeroDefaultModel | undefined;
  readonly registryUrl?: string | undefined;
  readonly providersUrl?: string | undefined;
  readonly familiesUrl?: string | undefined;
  readonly offlineMode?: boolean | undefined;
  readonly autoSyncOnBoot?: boolean | undefined;
  readonly defaultCooldownMs?: number | undefined;
  readonly credentialPools?: Readonly<Record<string, readonly string[]>> | undefined;
}

export interface ZeroState {
  readonly policy: ZeroPolicy;
  readonly defaultModel?: ZeroDefaultModel | undefined;
  readonly registryVersion: string;
  readonly registrySource: RegistrySource;
  readonly registryUpdatedAt: string;
  readonly totalModels: number;
  readonly visibleModels: number;
  readonly activeCooldowns: readonly CooldownEntry[];
  readonly recentFailovers: readonly FailoverEvent[];
}
