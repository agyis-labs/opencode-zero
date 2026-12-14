import { Rpc } from "@opencode/plugin/rpc";
import { Schema } from "effect";
import type {
  CapabilityTag,
  CatalogEntry,
  CatalogGroup,
  CaveatTag,
  CooldownEntry,
  ExplorerFacets,
  ExplorerFacetTag,
  FailoverAction,
  FailoverEvent,
  FamilyMeta,
  GroupByAxis,
  ModelTier,
  PriceCeiling,
  ProviderAuthMethod,
  ProviderCategory,
  ProviderMeta,
  ProviderStatus,
  RegistrySource,
  SortAxis,
  ZeroDefaultModel,
  ZeroPolicy,
  ZeroState,
} from "../shared/types.ts";

const PriceCeilingSchema = Schema.Literals(["off", "0.10", "0.25", "0.50"]);
const GroupByAxisSchema = Schema.Literals(["family", "exact_model", "provider", "flat"]);
const SortAxisSchema = Schema.Literals([
  "context_desc",
  "context_asc",
  "name_asc",
  "model_id_asc",
  "price_asc",
  "release_desc",
  "pool_size_desc",
]);
const ModelTierSchema = Schema.Literals([
  "free",
  "promo_free",
  "plan_included",
  "unbilled",
  "low_cost",
  "paid",
  "broken",
]);
const ProviderCategorySchema = Schema.Literals([
  "free_router",
  "billable_router",
  "free_sandbox",
  "plan_included",
  "unbilled",
  "broken_trap",
  "discontinued_trap",
]);
const ProviderStatusSchema = Schema.Literals([
  "active",
  "caveated",
  "billable",
  "broken",
  "discontinued",
]);
const ProviderAuthMethodSchema = Schema.Literals([
  "builtin_connect",
  "oauth",
  "local",
  "custom_config",
]);
const CaveatTagSchema = Schema.Literals([
  "privacy_logging",
  "non_commercial",
  "phone_verification",
  "regional_restriction",
  "web_only",
  "cli_only_403",
  "rate_limited",
  "billable_routing",
  "plan_quota",
  "discontinued_free_tier",
  "oauth_revoked",
  "terms_restriction",
]);
const CapabilityTagSchema = Schema.Literals([
  "chat",
  "code",
  "reasoning",
  "vision",
  "tool_use",
  "long_context",
  "multilingual",
  "fast",
  "moe",
  "open_weights",
]);
const RegistrySourceSchema = Schema.Literals(["embedded", "remote", "cache"]);
const FailoverActionSchema = Schema.Literals(["switch_model", "rotate_credential"]);
const ExplorerFacetTagSchema = Schema.Literals([
  "tools",
  "vision",
  "reasoning",
  "context_256k",
  "context_1m",
  "zero_only",
  "include_sandboxes",
  "include_caveats",
  "max_0_10",
]);

const ExplorerFacetsSchema = Schema.Struct({
  tools: Schema.optional(Schema.Boolean),
  vision: Schema.optional(Schema.Boolean),
  reasoning: Schema.optional(Schema.Boolean),
  minContext256k: Schema.optional(Schema.Boolean),
  minContext1m: Schema.optional(Schema.Boolean),
  zeroOnly: Schema.optional(Schema.Boolean),
  includeSandboxes: Schema.optional(Schema.Boolean),
  includeCaveats: Schema.optional(Schema.Boolean),
  maxCost010: Schema.optional(Schema.Boolean),
});

const ZeroPolicySchema = Schema.Struct({
  enabled: Schema.Boolean,
  hideBillable: Schema.Boolean,
  includeFreePromos: Schema.Boolean,
  includeFreeSandboxes: Schema.Boolean,
  includePlanIncluded: Schema.Boolean,
  includeUnbilled: Schema.Boolean,
  requireTools: Schema.Boolean,
  hideBrokenTraps: Schema.Boolean,
  hideDiscontinued: Schema.Boolean,
  hidePrivacyCaveats: Schema.Boolean,
  offlineMode: Schema.Boolean,
  priceCeiling: PriceCeilingSchema,
  groupBy: GroupByAxisSchema,
  sortBy: SortAxisSchema,
  autoFailoverOn429: Schema.Boolean,
  pinnedModels: Schema.Array(Schema.String),
  blockedProviders: Schema.Array(Schema.String),
});

const ZeroPolicyPatchSchema = Schema.Struct({
  enabled: Schema.optional(Schema.Boolean),
  hideBillable: Schema.optional(Schema.Boolean),
  includeFreePromos: Schema.optional(Schema.Boolean),
  includeFreeSandboxes: Schema.optional(Schema.Boolean),
  includePlanIncluded: Schema.optional(Schema.Boolean),
  includeUnbilled: Schema.optional(Schema.Boolean),
  requireTools: Schema.optional(Schema.Boolean),
  hideBrokenTraps: Schema.optional(Schema.Boolean),
  hideDiscontinued: Schema.optional(Schema.Boolean),
  hidePrivacyCaveats: Schema.optional(Schema.Boolean),
  offlineMode: Schema.optional(Schema.Boolean),
  priceCeiling: Schema.optional(PriceCeilingSchema),
  groupBy: Schema.optional(GroupByAxisSchema),
  sortBy: Schema.optional(SortAxisSchema),
  autoFailoverOn429: Schema.optional(Schema.Boolean),
  pinnedModels: Schema.optional(Schema.Array(Schema.String)),
  blockedProviders: Schema.optional(Schema.Array(Schema.String)),
});

const ZeroDefaultModelSchema = Schema.Struct({
  providerID: Schema.String,
  modelID: Schema.String,
  variant: Schema.optional(Schema.String),
});

const CooldownEntrySchema = Schema.Struct({
  key: Schema.String,
  providerID: Schema.String,
  modelID: Schema.String,
  reason: Schema.String,
  statusCode: Schema.optional(Schema.Number),
  startedAt: Schema.Number,
  expiresAt: Schema.Number,
  hitCount: Schema.Number,
});

const FailoverEventSchema = Schema.Struct({
  id: Schema.String,
  timestamp: Schema.Number,
  sessionID: Schema.optional(Schema.String),
  fromProviderID: Schema.String,
  fromModelID: Schema.String,
  toProviderID: Schema.String,
  toModelID: Schema.String,
  reason: Schema.String,
  statusCode: Schema.optional(Schema.Number),
  familyID: Schema.String,
  action: Schema.optional(FailoverActionSchema),
  credentialID: Schema.optional(Schema.String),
});

const ZeroStateSchema = Schema.Struct({
  policy: ZeroPolicySchema,
  defaultModel: Schema.optional(ZeroDefaultModelSchema),
  registryVersion: Schema.String,
  registrySource: RegistrySourceSchema,
  registryUpdatedAt: Schema.String,
  totalModels: Schema.Number,
  visibleModels: Schema.Number,
  activeCooldowns: Schema.Array(CooldownEntrySchema),
  recentFailovers: Schema.Array(FailoverEventSchema),
});

const CatalogEntrySchema = Schema.Struct({
  key: Schema.String,
  providerID: Schema.String,
  modelID: Schema.String,
  name: Schema.String,
  familyID: Schema.String,
  tier: ModelTierSchema,
  isFreePromotion: Schema.Boolean,
  inputCostPerMillion: Schema.Number,
  outputCostPerMillion: Schema.Number,
  effectiveCostPerMillion: Schema.Number,
  contextLimit: Schema.Number,
  outputLimit: Schema.Number,
  releaseDate: Schema.optional(Schema.String),
  capabilities: Schema.Array(Schema.String),
  supportsTools: Schema.optional(Schema.Boolean),
  providerCategory: Schema.optional(ProviderCategorySchema),
  badges: Schema.optional(Schema.Array(Schema.String)),
  variants: Schema.Array(Schema.String),
  visible: Schema.Boolean,
  visibilityReason: Schema.String,
  inCooldown: Schema.Boolean,
  cooldownUntil: Schema.optional(Schema.Number),
  caveats: Schema.Array(Schema.String),
});

const CatalogGroupSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  axis: GroupByAxisSchema,
  poolSize: Schema.Number,
  bestContextLimit: Schema.Number,
  lowestEffectiveCost: Schema.Number,
  entries: Schema.Array(CatalogEntrySchema),
});

const ProviderMetaSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  category: ProviderCategorySchema,
  status: ProviderStatusSchema,
  zeroEligible: Schema.Boolean,
  billableRisk: Schema.Boolean,
  aliases: Schema.Array(Schema.String),
  quotaSummary: Schema.optional(Schema.String),
  caveats: Schema.Array(CaveatTagSchema),
  docsUrl: Schema.optional(Schema.String),
  notes: Schema.String,
  opencodeProviderId: Schema.optional(Schema.String),
  authMethod: Schema.optional(ProviderAuthMethodSchema),
  envVars: Schema.optional(Schema.Array(Schema.String)),
  noCardRequired: Schema.optional(Schema.Boolean),
  signupUrl: Schema.optional(Schema.String),
  configured: Schema.optional(Schema.Boolean),
  visibleModelCount: Schema.optional(Schema.Number),
  totalModelCount: Schema.optional(Schema.Number),
});

const FamilyMetaSchema = Schema.Struct({
  id: Schema.String,
  displayName: Schema.String,
  vendor: Schema.String,
  aliases: Schema.Array(Schema.String),
  capabilities: Schema.Array(CapabilityTagSchema),
  contextWindow: Schema.Number,
  releaseDate: Schema.optional(Schema.String),
  openWeights: Schema.Boolean,
});

const ErrorDetailSchema = Schema.Struct({
  code: Schema.String,
  detail: Schema.optional(Schema.String),
});

const EmptyInputSchema = Schema.Struct({});

const SetDefaultModelInputSchema = Schema.Struct({
  providerID: Schema.String,
  modelID: Schema.String,
  variant: Schema.optional(Schema.String),
  sessionID: Schema.optional(Schema.String),
});

const SetDefaultModelOutputSchema = Schema.Struct({
  providerID: Schema.String,
  modelID: Schema.String,
  variant: Schema.optional(Schema.String),
  appliedToSession: Schema.Boolean,
});

const ListCatalogInputSchema = Schema.Struct({
  includeHidden: Schema.optional(Schema.Boolean),
  groupBy: Schema.optional(GroupByAxisSchema),
  sortBy: Schema.optional(SortAxisSchema),
  search: Schema.optional(Schema.String),
  providerID: Schema.optional(Schema.String),
  facets: Schema.optional(ExplorerFacetsSchema),
  facetTags: Schema.optional(Schema.Array(ExplorerFacetTagSchema)),
});

const ListCatalogOutputSchema = Schema.Struct({
  totalModels: Schema.Number,
  visibleModels: Schema.Number,
  groupBy: GroupByAxisSchema,
  sortBy: SortAxisSchema,
  groups: Schema.Array(CatalogGroupSchema),
});

const SyncRegistryInputSchema = Schema.Struct({
  force: Schema.optional(Schema.Boolean),
  url: Schema.optional(Schema.String),
  providersUrl: Schema.optional(Schema.String),
  familiesUrl: Schema.optional(Schema.String),
});

const SyncRegistryOutputSchema = Schema.Struct({
  updated: Schema.Boolean,
  schemaVersion: Schema.String,
  updatedAt: Schema.String,
  source: RegistrySourceSchema,
  providerCount: Schema.Number,
  familyCount: Schema.Number,
  etag: Schema.optional(Schema.String),
});

const ListProvidersInputSchema = Schema.Struct({
  category: Schema.optional(ProviderCategorySchema),
  zeroEligibleOnly: Schema.optional(Schema.Boolean),
});

const ListProvidersOutputSchema = Schema.Struct({
  schemaVersion: Schema.String,
  updatedAt: Schema.String,
  providers: Schema.Array(ProviderMetaSchema),
});

const ClearCooldownInputSchema = Schema.Struct({
  key: Schema.optional(Schema.String),
  providerID: Schema.optional(Schema.String),
  modelID: Schema.optional(Schema.String),
  all: Schema.optional(Schema.Boolean),
});

const ClearCooldownOutputSchema = Schema.Struct({
  clearedCount: Schema.Number,
  remainingCooldowns: Schema.Array(CooldownEntrySchema),
});

const FailoverNextInputSchema = Schema.Struct({
  sessionID: Schema.optional(Schema.String),
  fromProviderID: Schema.String,
  fromModelID: Schema.String,
  reason: Schema.optional(Schema.String),
  statusCode: Schema.optional(Schema.Number),
  cooldownMs: Schema.optional(Schema.Number),
});

const FailoverNextOutputSchema = Schema.Struct({
  switched: Schema.Boolean,
  event: FailoverEventSchema,
});

const StateChangedEventSchema = Schema.Struct({
  reason: Schema.String,
  state: ZeroStateSchema,
});

const FailoverTriggeredEventSchema = Schema.Struct({
  event: FailoverEventSchema,
});

export const ZERO_RPC_ID = "opencode-zero" as const;

export const ZeroRpc = Rpc.define({
  id: ZERO_RPC_ID,
  methods: {
    getState: {
      input: Schema.toStandardSchemaV1(EmptyInputSchema),
      output: Schema.toStandardSchemaV1(ZeroStateSchema),
    },
    setPolicy: {
      input: Schema.toStandardSchemaV1(ZeroPolicyPatchSchema),
      output: Schema.toStandardSchemaV1(ZeroStateSchema),
      errors: {
        invalid_policy: Schema.toStandardSchemaV1(ErrorDetailSchema),
      },
    },
    setDefaultModel: {
      input: Schema.toStandardSchemaV1(SetDefaultModelInputSchema),
      output: Schema.toStandardSchemaV1(SetDefaultModelOutputSchema),
      errors: {
        model_not_found: Schema.toStandardSchemaV1(ErrorDetailSchema),
        model_blocked_by_policy: Schema.toStandardSchemaV1(ErrorDetailSchema),
      },
    },
    listCatalog: {
      input: Schema.toStandardSchemaV1(ListCatalogInputSchema),
      output: Schema.toStandardSchemaV1(ListCatalogOutputSchema),
    },
    syncRegistry: {
      input: Schema.toStandardSchemaV1(SyncRegistryInputSchema),
      output: Schema.toStandardSchemaV1(SyncRegistryOutputSchema),
      errors: {
        registry_sync_failed: Schema.toStandardSchemaV1(ErrorDetailSchema),
      },
    },
    listProviders: {
      input: Schema.toStandardSchemaV1(ListProvidersInputSchema),
      output: Schema.toStandardSchemaV1(ListProvidersOutputSchema),
    },
    clearCooldown: {
      input: Schema.toStandardSchemaV1(ClearCooldownInputSchema),
      output: Schema.toStandardSchemaV1(ClearCooldownOutputSchema),
      errors: {
        invalid_target: Schema.toStandardSchemaV1(ErrorDetailSchema),
      },
    },
    failoverNext: {
      input: Schema.toStandardSchemaV1(FailoverNextInputSchema),
      output: Schema.toStandardSchemaV1(FailoverNextOutputSchema),
      errors: {
        no_failover_candidate: Schema.toStandardSchemaV1(ErrorDetailSchema),
      },
    },
  },
  events: {
    stateChanged: {
      schema: Schema.toStandardSchemaV1(StateChangedEventSchema),
    },
    failoverTriggered: {
      schema: Schema.toStandardSchemaV1(FailoverTriggeredEventSchema),
    },
  },
});

export type ZeroRpcDefinition = typeof ZeroRpc;

export type ZeroPolicyPatch = Schema.Schema.Type<typeof ZeroPolicyPatchSchema>;
export type SetDefaultModelInput = Schema.Schema.Type<typeof SetDefaultModelInputSchema>;
export type SetDefaultModelOutput = Schema.Schema.Type<typeof SetDefaultModelOutputSchema>;
export type ListCatalogInput = Schema.Schema.Type<typeof ListCatalogInputSchema>;
export type ListCatalogOutput = Schema.Schema.Type<typeof ListCatalogOutputSchema>;
export type SyncRegistryInput = Schema.Schema.Type<typeof SyncRegistryInputSchema>;
export type SyncRegistryOutput = Schema.Schema.Type<typeof SyncRegistryOutputSchema>;
export type ListProvidersInput = Schema.Schema.Type<typeof ListProvidersInputSchema>;
export type ListProvidersOutput = Schema.Schema.Type<typeof ListProvidersOutputSchema>;
export type ClearCooldownInput = Schema.Schema.Type<typeof ClearCooldownInputSchema>;
export type ClearCooldownOutput = Schema.Schema.Type<typeof ClearCooldownOutputSchema>;
export type FailoverNextInput = Schema.Schema.Type<typeof FailoverNextInputSchema>;
export type FailoverNextOutput = Schema.Schema.Type<typeof FailoverNextOutputSchema>;
export type StateChangedEvent = Schema.Schema.Type<typeof StateChangedEventSchema>;
export type FailoverTriggeredEvent = Schema.Schema.Type<typeof FailoverTriggeredEventSchema>;

// Compile-time assertions keeping shared types and RPC schemas aligned.
type AssertAssignable<T, _U extends T> = true;
export type _ZeroContractAlignment = [
  AssertAssignable<Rpc.PortableDefinition, typeof ZeroRpc>,
  AssertAssignable<PriceCeiling, Schema.Schema.Type<typeof PriceCeilingSchema>>,
  AssertAssignable<GroupByAxis, Schema.Schema.Type<typeof GroupByAxisSchema>>,
  AssertAssignable<SortAxis, Schema.Schema.Type<typeof SortAxisSchema>>,
  AssertAssignable<ModelTier, Schema.Schema.Type<typeof ModelTierSchema>>,
  AssertAssignable<ProviderCategory, Schema.Schema.Type<typeof ProviderCategorySchema>>,
  AssertAssignable<ProviderStatus, Schema.Schema.Type<typeof ProviderStatusSchema>>,
  AssertAssignable<ProviderAuthMethod, Schema.Schema.Type<typeof ProviderAuthMethodSchema>>,
  AssertAssignable<CaveatTag, Schema.Schema.Type<typeof CaveatTagSchema>>,
  AssertAssignable<CapabilityTag, Schema.Schema.Type<typeof CapabilityTagSchema>>,
  AssertAssignable<RegistrySource, Schema.Schema.Type<typeof RegistrySourceSchema>>,
  AssertAssignable<FailoverAction, Schema.Schema.Type<typeof FailoverActionSchema>>,
  AssertAssignable<ExplorerFacetTag, Schema.Schema.Type<typeof ExplorerFacetTagSchema>>,
  AssertAssignable<ExplorerFacets, Schema.Schema.Type<typeof ExplorerFacetsSchema>>,
  AssertAssignable<ZeroPolicy, Schema.Schema.Type<typeof ZeroPolicySchema>>,
  AssertAssignable<ZeroDefaultModel, Schema.Schema.Type<typeof ZeroDefaultModelSchema>>,
  AssertAssignable<CooldownEntry, Schema.Schema.Type<typeof CooldownEntrySchema>>,
  AssertAssignable<FailoverEvent, Schema.Schema.Type<typeof FailoverEventSchema>>,
  AssertAssignable<ZeroState, Schema.Schema.Type<typeof ZeroStateSchema>>,
  AssertAssignable<CatalogEntry, Schema.Schema.Type<typeof CatalogEntrySchema>>,
  AssertAssignable<CatalogGroup, Schema.Schema.Type<typeof CatalogGroupSchema>>,
  AssertAssignable<ProviderMeta, Schema.Schema.Type<typeof ProviderMetaSchema>>,
  AssertAssignable<FamilyMeta, Schema.Schema.Type<typeof FamilyMetaSchema>>,
];
