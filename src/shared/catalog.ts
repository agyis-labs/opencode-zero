import type {
  CatalogEntry,
  CatalogGroup,
  CooldownEntry,
  FamilyMeta,
  GroupByAxis,
  ModelCostTier,
  ModelTier,
  PriceCeiling,
  ProviderCategory,
  ProviderMeta,
  RawModelInput,
  SortAxis,
  ZeroPolicy,
} from "./types.ts";

export interface ExtractedModelCost {
  readonly hasCostData: boolean;
  readonly input: number;
  readonly output: number;
  readonly maxInput: number;
  readonly maxOutput: number;
  readonly effective: number;
  readonly isZeroCost: boolean;
  readonly hasTieredContextPricing: boolean;
}

export interface PolicyVisibilityResult {
  readonly visible: boolean;
  readonly reason: string;
}

export interface NormalizeCatalogOptions {
  readonly providerMeta?: ProviderMeta | undefined;
  readonly providers?: readonly ProviderMeta[] | undefined;
  readonly families?: readonly FamilyMeta[] | undefined;
  readonly cooldown?: CooldownEntry | undefined;
  readonly now?: number | undefined;
}

export interface SelectFailoverOptions {
  readonly strictZero?: boolean | undefined;
  readonly blockedProviders?: readonly string[] | undefined;
}

const FREE_ROUTER_IDS = new Set<string>([
  "openrouter/free",
  "openrouter:free",
  "openrouter-free",
  "kilo-auto/free",
  "kilo/openrouter/free",
  "kilo-free",
  "orcarouter/free",
  "orca/free",
  "orcarouter-free",
]);

const BILLABLE_ROUTER_IDS = new Set<string>([
  "openrouter/auto",
  "openrouter-auto",
  "fusion",
  "fusion-router",
  "fusion/auto",
  "pareto-code",
  "pareto/code",
  "pareto-router",
  "github-copilot/auto",
  "copilot/auto",
  "github-copilot-auto",
]);

const PRIVACY_OR_RESTRICTION_CAVEATS = new Set<string>([
  "privacy_logging",
  "non_commercial",
  "phone_verification",
  "regional_restriction",
  "terms_restriction",
]);

const BADGE_CAVEATS = new Set<string>([
  "web_only",
  "cli_only_403",
  "privacy_logging",
  "non_commercial",
  "phone_verification",
  "regional_restriction",
  "discontinued_free_tier",
  "oauth_revoked",
  "billable_routing",
]);

const ROUTE_SUFFIX_RE = /:(free|exacto|extended|thinking|nitro|floor|beta|online)$/i;
const DATE_SUFFIX_RE = /[-_](20\d{2}[-_]?\d{2}[-_]?\d{2}|\d{4})$/;
const QUANT_SUFFIX_RE = /[-_](fp8|bf16|fp16|int8|int4|awq|gptq|gguf|q4[_a-z0-9]*|q8[_a-z0-9]*)$/i;
const MULTI_SEP_RE = /[\s_.]+/g;
const MULTI_DASH_RE = /-+/g;
const NON_SLUG_RE = /[^a-z0-9-]/g;

function normalizeSlug(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return "unknown";
  const withoutAt = trimmed.split("@")[0] ?? trimmed;
  const segments = withoutAt.split("/").filter((part) => part.length > 0);
  const tail = segments[segments.length - 1] ?? withoutAt;

  let cleaned = tail
    .toLowerCase()
    .replace(ROUTE_SUFFIX_RE, "")
    .replace(QUANT_SUFFIX_RE, "")
    .replace(DATE_SUFFIX_RE, "")
    .replace(MULTI_SEP_RE, "-")
    .replace(NON_SLUG_RE, "-")
    .replace(MULTI_DASH_RE, "-")
    .replace(/^-+|-+$/g, "");

  return cleaned.length > 0 ? cleaned : "unknown";
}

function compactFamilyToken(slug: string): string {
  return slug
    .replace(/\b(qwen|gemma|llama|glm|deepseek|nemotron|mistral|phi|kimi|minimax|step)-(\d)/g, "$1$2")
    .replace(/-instruct$/, "")
    .replace(/-chat$/, "");
}

export function buildCatalogKey(providerID: string, modelID: string): string {
  return `${providerID}/${modelID}`;
}

export function isFreeRouterKey(providerID: string, modelID: string): boolean {
  const fullKey = buildCatalogKey(providerID, modelID).toLowerCase();
  return (
    FREE_ROUTER_IDS.has(fullKey) ||
    FREE_ROUTER_IDS.has(modelID.toLowerCase()) ||
    FREE_ROUTER_IDS.has(providerID.toLowerCase())
  );
}

export function isBillableRouterKey(providerID: string, modelID: string): boolean {
  const fullKey = buildCatalogKey(providerID, modelID).toLowerCase();
  return (
    BILLABLE_ROUTER_IDS.has(fullKey) ||
    BILLABLE_ROUTER_IDS.has(modelID.toLowerCase()) ||
    BILLABLE_ROUTER_IDS.has(providerID.toLowerCase())
  );
}

export function hasPrivacyOrRestrictionCaveat(caveats: readonly string[]): boolean {
  return caveats.some((caveat) => PRIVACY_OR_RESTRICTION_CAVEATS.has(caveat));
}

export function isZeroTierEntry(
  entry: Pick<CatalogEntry, "tier" | "effectiveCostPerMillion" | "providerCategory">,
): boolean {
  if (entry.providerCategory === "billable_router") return false;
  if (entry.tier === "broken" || entry.tier === "paid" || entry.tier === "low_cost") return false;
  return entry.effectiveCostPerMillion <= 0;
}

function matchesProviderKey(provider: ProviderMeta, key: string): boolean {
  if (provider.id.toLowerCase() === key) return true;
  return provider.aliases.some((alias) => alias.toLowerCase() === key);
}

export function findProviderMeta(
  providerID: string,
  modelID: string,
  providers?: readonly ProviderMeta[],
): ProviderMeta | undefined {
  if (providers === undefined || providers.length === 0) return undefined;

  const fullKey = buildCatalogKey(providerID, modelID).toLowerCase();
  const modelKey = modelID.toLowerCase();
  const provKey = providerID.toLowerCase();

  for (const provider of providers) {
    if (matchesProviderKey(provider, fullKey)) return provider;
  }
  for (const provider of providers) {
    const isRouterOrScoped =
      provider.id.includes("/") ||
      provider.category === "free_router" ||
      provider.category === "billable_router";
    if (isRouterOrScoped && matchesProviderKey(provider, modelKey)) return provider;
  }
  for (const provider of providers) {
    if (matchesProviderKey(provider, provKey)) return provider;
  }
  return undefined;
}

export function findFamilyMeta(
  familyID: string,
  families?: readonly FamilyMeta[],
): FamilyMeta | undefined {
  if (families === undefined || families.length === 0) return undefined;
  const lower = familyID.toLowerCase();
  return families.find((family) => family.id.toLowerCase() === lower);
}

export function normalizeFamilyId(
  modelID: string,
  explicitFamily?: string,
  families?: readonly FamilyMeta[],
): string {
  const candidates: string[] = [];
  if (explicitFamily !== undefined && explicitFamily.trim().length > 0) {
    candidates.push(normalizeSlug(explicitFamily));
  }
  candidates.push(normalizeSlug(modelID));

  if (families !== undefined && families.length > 0) {
    for (const candidate of candidates) {
      for (const family of families) {
        if (normalizeSlug(family.id) === candidate) return family.id;
        if (family.aliases.some((alias) => normalizeSlug(alias) === candidate)) return family.id;
      }
    }
    for (const candidate of candidates) {
      const compact = compactFamilyToken(candidate);
      for (const family of families) {
        if (compactFamilyToken(normalizeSlug(family.id)) === compact) return family.id;
        if (family.aliases.some((alias) => compactFamilyToken(normalizeSlug(alias)) === compact)) {
          return family.id;
        }
      }
    }
  }

  return candidates[0] ?? "unknown";
}

export function isFreePromotion(model: RawModelInput): boolean {
  return model.experimental?.promotion?.factor === 0;
}

const EMPTY_COST: ExtractedModelCost = {
  hasCostData: false,
  input: 0,
  output: 0,
  maxInput: 0,
  maxOutput: 0,
  effective: 0,
  isZeroCost: false,
  hasTieredContextPricing: false,
};

export function extractModelCost(cost?: readonly ModelCostTier[]): ExtractedModelCost {
  if (cost === undefined || cost.length === 0) return EMPTY_COST;

  const baseTier =
    cost.find(
      (entry) =>
        (entry.tier === undefined || entry.tier.size === 0) &&
        (entry.contextOver === undefined || entry.contextOver === 0),
    ) ?? cost[0];
  if (baseTier === undefined) return EMPTY_COST;

  const sanitize = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 0);
  const input = sanitize(baseTier.input);
  const output = sanitize(baseTier.output);

  let maxInput = 0;
  let maxOutput = 0;
  let allZero = true;
  let hasTieredContextPricing = false;

  for (const entry of cost) {
    const tIn = Number.isFinite(entry.input) ? Math.max(0, entry.input) : Number.POSITIVE_INFINITY;
    const tOut = Number.isFinite(entry.output) ? Math.max(0, entry.output) : Number.POSITIVE_INFINITY;
    const cRead = entry.cache !== undefined && Number.isFinite(entry.cache.read) ? Math.max(0, entry.cache.read) : 0;
    const cWrite = entry.cache !== undefined && Number.isFinite(entry.cache.write) ? Math.max(0, entry.cache.write) : 0;

    if (tIn > maxInput) maxInput = tIn;
    if (tOut > maxOutput) maxOutput = tOut;
    if (tIn > 0 || tOut > 0 || cRead > 0 || cWrite > 0) allZero = false;
    if (
      (entry.tier !== undefined && entry.tier.size > 0) ||
      (entry.contextOver !== undefined && entry.contextOver > 0)
    ) {
      hasTieredContextPricing = true;
    }
  }

  // Use maximum tier cost across all contextOver / context tiers so price ceilings
  // cannot be bypassed when a base tier is $0 and an upper context tier is paid.
  return {
    hasCostData: true,
    input,
    output,
    maxInput,
    maxOutput,
    effective: Math.max(maxInput, maxOutput),
    isZeroCost: allZero,
    hasTieredContextPricing,
  };
}

export function parsePriceCeiling(ceiling: PriceCeiling): number | null {
  if (ceiling === "off") return null;
  const parsed = Number.parseFloat(ceiling);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function isMixedGatewayMeta(providerMeta?: ProviderMeta): boolean {
  return (
    providerMeta?.category === "free_router" ||
    providerMeta?.id === "opencode-console"
  );
}

export function classifyTier(model: RawModelInput, providerMeta?: ProviderMeta): ModelTier {
  if (
    providerMeta?.status === "broken" ||
    providerMeta?.category === "broken_trap" ||
    providerMeta?.status === "discontinued" ||
    providerMeta?.category === "discontinued_trap" ||
    model.status === "deprecated"
  ) {
    return "broken";
  }

  if (isFreePromotion(model)) return "promo_free";
  if (isFreeRouterKey(model.providerID, model.id)) {
    return "free";
  }

  const billableRouter =
    providerMeta?.category === "billable_router" || isBillableRouterKey(model.providerID, model.id);
  const cost = extractModelCost(model.cost);
  if (billableRouter || providerMeta?.billableRisk === true) {
    if (!billableRouter && cost.hasCostData && cost.effective > 0 && cost.effective <= 0.5) {
      return "low_cost";
    }
    return "paid";
  }

  if (providerMeta?.category === "plan_included") return "plan_included";

  // Explicit positive token pricing overrides free_router / unbilled / sandbox defaults so paid
  // models hosted on mixed routers (e.g. OpenRouter, Kilo, AIHubMix, OpenCode) never leak as $0.
  if (cost.hasCostData && !cost.isZeroCost) {
    return cost.effective <= 0.5 ? "low_cost" : "paid";
  }

  if (model.id.toLowerCase().endsWith(":free")) return "free";

  // Mixed gateways (free routers & OpenCode Console) must fail closed when pricing metadata is absent.
  if (isMixedGatewayMeta(providerMeta)) {
    if (!cost.hasCostData) {
      return "paid";
    }
    return providerMeta?.category === "unbilled" ? "unbilled" : "free";
  }

  if (providerMeta?.category === "unbilled") return "unbilled";
  if (cost.hasCostData) {
    return "free";
  }
  return providerMeta?.zeroEligible === true ? "free" : "paid";
}

export function resolveSupportsTools(model: RawModelInput, familyMeta?: FamilyMeta): boolean {
  if (model.supportsTools !== undefined) return model.supportsTools;
  if (model.capabilities !== undefined) {
    return model.capabilities.includes("tool_use") || model.capabilities.includes("tools");
  }
  if (familyMeta !== undefined) return familyMeta.capabilities.includes("tool_use");
  return true;
}

export function computeModelBadges(params: {
  readonly tier: ModelTier;
  readonly providerCategory?: ProviderCategory | undefined;
  readonly isFreePromotion: boolean;
  readonly caveats: readonly string[];
  readonly inCooldown: boolean;
  readonly hasTieredContextPricing: boolean;
}): readonly string[] {
  const badges = new Set<string>();
  const tierBadge: Record<ModelTier, string> = {
    free: "$0",
    promo_free: "promo_free",
    plan_included: "plan_included",
    unbilled: "unbilled",
    low_cost: "ultra_cheap",
    paid: "paid",
    broken: "broken_trap",
  };
  badges.add(tierBadge[params.tier]);
  if (params.providerCategory !== undefined) badges.add(params.providerCategory);
  if (params.isFreePromotion) badges.add("promo_free");
  for (const caveat of params.caveats) {
    if (BADGE_CAVEATS.has(caveat)) badges.add(caveat);
  }
  if (params.hasTieredContextPricing) badges.add("tiered_context_cost");
  if (params.inCooldown) badges.add("cooldown");
  return Array.from(badges);
}

export function evaluatePolicyVisibility(
  entry: Pick<
    CatalogEntry,
    "key" | "providerID" | "modelID" | "tier" | "isFreePromotion" | "effectiveCostPerMillion"
  > & {
    readonly supportsTools?: boolean | undefined;
    readonly providerCategory?: ProviderCategory | undefined;
    readonly caveats?: readonly string[] | undefined;
    readonly hasCostData?: boolean | undefined;
  },
  policy: ZeroPolicy,
  providerMeta?: ProviderMeta,
): PolicyVisibilityResult {
  if (!policy.enabled) return { visible: true, reason: "policy_disabled" };
  if (policy.pinnedModels.includes(entry.key)) return { visible: true, reason: "pinned" };
  if (policy.blockedProviders.includes(entry.providerID)) {
    return { visible: false, reason: "blocked_provider" };
  }

  const category = providerMeta?.category ?? entry.providerCategory;
  if (
    policy.hideDiscontinued &&
    (providerMeta?.status === "discontinued" || category === "discontinued_trap")
  ) {
    return { visible: false, reason: "discontinued" };
  }
  if (
    policy.hideBrokenTraps &&
    (entry.tier === "broken" || providerMeta?.status === "broken" || category === "broken_trap")
  ) {
    return { visible: false, reason: "broken_trap" };
  }
  if (policy.requireTools && entry.supportsTools === false) {
    return { visible: false, reason: "tools_required" };
  }
  if (!policy.includeFreeSandboxes && category === "free_sandbox") {
    return { visible: false, reason: "sandbox_excluded" };
  }

  const combinedCaveats =
    providerMeta !== undefined
      ? [...providerMeta.caveats, ...(entry.caveats ?? [])]
      : (entry.caveats ?? []);
  if (policy.hidePrivacyCaveats && hasPrivacyOrRestrictionCaveat(combinedCaveats)) {
    return { visible: false, reason: "privacy_caveat" };
  }
  if (
    policy.hideBillable &&
    (category === "billable_router" || isBillableRouterKey(entry.providerID, entry.modelID))
  ) {
    return { visible: false, reason: "billable_router_hidden" };
  }

  switch (entry.tier) {
    case "free":
      return { visible: true, reason: "free" };
    case "promo_free":
      return policy.includeFreePromos
        ? { visible: true, reason: "free_promotion" }
        : { visible: false, reason: "promo_excluded" };
    case "plan_included":
      return policy.includePlanIncluded
        ? { visible: true, reason: "plan_included" }
        : { visible: false, reason: "plan_excluded" };
    case "unbilled":
      return policy.includeUnbilled
        ? { visible: true, reason: "unbilled" }
        : { visible: false, reason: "unbilled_excluded" };
    case "broken":
      return { visible: true, reason: "broken_allowed" };
    case "low_cost":
    case "paid": {
      if (!policy.hideBillable) return { visible: true, reason: "billable_allowed" };
      const ceiling = parsePriceCeiling(policy.priceCeiling);
      const hasKnownCost = entry.hasCostData ?? true;
      if (
        ceiling !== null &&
        hasKnownCost &&
        Number.isFinite(entry.effectiveCostPerMillion) &&
        entry.effectiveCostPerMillion <= ceiling
      ) {
        return { visible: true, reason: "within_price_ceiling" };
      }
      return { visible: false, reason: "billable_hidden" };
    }
  }
}

export function normalizeCatalogEntry(
  model: RawModelInput,
  policy: ZeroPolicy,
  options?: NormalizeCatalogOptions,
): CatalogEntry {
  const providerMeta =
    options?.providerMeta ?? findProviderMeta(model.providerID, model.id, options?.providers);
  const now = options?.now ?? Date.now();
  const key = buildCatalogKey(model.providerID, model.id);
  const familyID = normalizeFamilyId(model.id, model.family, options?.families);
  const familyMeta = findFamilyMeta(familyID, options?.families);
  const promoFree = isFreePromotion(model);
  const tier = classifyTier(model, providerMeta);
  const cost = extractModelCost(model.cost);

  const rawCategory: ProviderCategory | undefined =
    providerMeta?.category ??
    (isFreeRouterKey(model.providerID, model.id)
      ? "free_router"
      : isBillableRouterKey(model.providerID, model.id)
        ? "billable_router"
        : undefined);
  const inferredCategory: ProviderCategory | undefined =
    rawCategory === "free_router" &&
    (tier === "paid" || tier === "low_cost") &&
    !isFreeRouterKey(model.providerID, model.id)
      ? undefined
      : rawCategory;

  const effectiveCost =
    tier === "free" || tier === "promo_free" || tier === "plan_included" || tier === "unbilled"
      ? 0
      : cost.hasCostData
        ? cost.effective
        : Number.POSITIVE_INFINITY;

  const supportsTools = resolveSupportsTools(model, familyMeta);
  const capabilitySet = new Set<string>(model.capabilities ?? []);
  if (supportsTools && model.capabilities === undefined && familyMeta !== undefined) {
    for (const cap of familyMeta.capabilities) capabilitySet.add(cap);
  }
  if (model.supportsTools === true) capabilitySet.add("tool_use");
  if (model.supportsVision === true) capabilitySet.add("vision");
  if (model.supportsReasoning === true) capabilitySet.add("reasoning");

  const caveats: string[] = providerMeta !== undefined ? [...providerMeta.caveats] : [];
  if (promoFree) {
    const until = model.experimental?.promotion?.until;
    caveats.push(until !== undefined ? `promo_until:${until}` : "promo_free");
  }

  const visibility = evaluatePolicyVisibility(
    {
      key,
      providerID: model.providerID,
      modelID: model.id,
      tier,
      isFreePromotion: promoFree,
      effectiveCostPerMillion: effectiveCost,
      supportsTools,
      ...(inferredCategory !== undefined ? { providerCategory: inferredCategory } : {}),
      caveats,
      hasCostData: cost.hasCostData,
    },
    policy,
    providerMeta,
  );

  const activeCooldown =
    options?.cooldown !== undefined && options.cooldown.expiresAt > now ? options.cooldown : undefined;

  const badges = computeModelBadges({
    tier,
    providerCategory: inferredCategory,
    isFreePromotion: promoFree,
    caveats,
    inCooldown: activeCooldown !== undefined,
    hasTieredContextPricing: cost.hasTieredContextPricing,
  });

  const resolvedReleaseDate = model.releaseDate ?? familyMeta?.releaseDate;

  return {
    key,
    providerID: model.providerID,
    modelID: model.id,
    name: model.name ?? model.id,
    familyID,
    tier,
    isFreePromotion: promoFree,
    inputCostPerMillion: cost.input,
    outputCostPerMillion: cost.output,
    effectiveCostPerMillion: Number.isFinite(effectiveCost) ? effectiveCost : 0,
    contextLimit: model.contextLimit ?? familyMeta?.contextWindow ?? 0,
    outputLimit: model.outputLimit ?? 0,
    ...(resolvedReleaseDate !== undefined ? { releaseDate: resolvedReleaseDate } : {}),
    capabilities: Array.from(capabilitySet),
    supportsTools,
    ...(inferredCategory !== undefined ? { providerCategory: inferredCategory } : {}),
    badges,
    variants: model.variants !== undefined ? [...model.variants] : [],
    visible: visibility.visible,
    visibilityReason: visibility.reason,
    inCooldown: activeCooldown !== undefined,
    ...(activeCooldown !== undefined ? { cooldownUntil: activeCooldown.expiresAt } : {}),
    caveats,
  };
}

function compareEntries(a: CatalogEntry, b: CatalogEntry, sortBy: SortAxis): number {
  switch (sortBy) {
    case "context_desc":
      return b.contextLimit - a.contextLimit || a.name.localeCompare(b.name);
    case "context_asc":
      return a.contextLimit - b.contextLimit || a.name.localeCompare(b.name);
    case "name_asc":
      return a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
    case "model_id_asc":
      return a.modelID.localeCompare(b.modelID) || a.providerID.localeCompare(b.providerID);
    case "price_asc":
      return (
        a.effectiveCostPerMillion - b.effectiveCostPerMillion ||
        b.contextLimit - a.contextLimit ||
        a.name.localeCompare(b.name)
      );
    case "release_desc":
      return (b.releaseDate ?? "").localeCompare(a.releaseDate ?? "") || b.contextLimit - a.contextLimit;
    case "pool_size_desc":
      return b.contextLimit - a.contextLimit || a.name.localeCompare(b.name);
  }
}

function compareGroups(a: CatalogGroup, b: CatalogGroup, sortBy: SortAxis): number {
  switch (sortBy) {
    case "pool_size_desc":
      return b.poolSize - a.poolSize || b.bestContextLimit - a.bestContextLimit;
    case "context_desc":
      return b.bestContextLimit - a.bestContextLimit || a.label.localeCompare(b.label);
    case "context_asc":
      return a.bestContextLimit - b.bestContextLimit || a.label.localeCompare(b.label);
    case "price_asc":
      return a.lowestEffectiveCost - b.lowestEffectiveCost || b.bestContextLimit - a.bestContextLimit;
    case "name_asc":
    case "model_id_asc":
      return a.label.localeCompare(b.label);
    case "release_desc":
      return (
        (b.entries[0]?.releaseDate ?? "").localeCompare(a.entries[0]?.releaseDate ?? "") ||
        b.bestContextLimit - a.bestContextLimit
      );
  }
}

export function groupAndSortCatalog(
  entries: readonly CatalogEntry[],
  groupBy: GroupByAxis,
  sortBy: SortAxis,
): readonly CatalogGroup[] {
  const buckets = new Map<string, { label: string; items: CatalogEntry[] }>();
  for (const entry of entries) {
    const id =
      groupBy === "family"
        ? entry.familyID
        : groupBy === "exact_model"
          ? entry.modelID
          : groupBy === "provider"
            ? entry.providerID
            : "all";
    const label = groupBy === "flat" ? "All Models" : id;
    const existing = buckets.get(id);
    if (existing !== undefined) existing.items.push(entry);
    else buckets.set(id, { label, items: [entry] });
  }

  const groups: CatalogGroup[] = [];
  for (const [id, bucket] of buckets) {
    const sorted = [...bucket.items].sort((a, b) => compareEntries(a, b, sortBy));
    let bestContextLimit = 0;
    let lowestEffectiveCost = Number.POSITIVE_INFINITY;
    for (const item of sorted) {
      if (item.contextLimit > bestContextLimit) bestContextLimit = item.contextLimit;
      if (item.effectiveCostPerMillion < lowestEffectiveCost) {
        lowestEffectiveCost = item.effectiveCostPerMillion;
      }
    }
    groups.push({
      id,
      label: bucket.label,
      axis: groupBy,
      poolSize: sorted.length,
      bestContextLimit,
      lowestEffectiveCost: Number.isFinite(lowestEffectiveCost) ? lowestEffectiveCost : 0,
      entries: sorted,
    });
  }
  groups.sort((a, b) => compareGroups(a, b, sortBy));
  return groups;
}

export function selectFailoverCandidate(
  entries: readonly CatalogEntry[],
  fromKey: string,
  cooldownKeys: ReadonlySet<string>,
  options?: SelectFailoverOptions,
): CatalogEntry | null {
  const source = entries.find((entry) => entry.key === fromKey);
  const blockedProviders = new Set(options?.blockedProviders ?? []);

  // Strict zero-escalation invariant: NEVER escalate $0 -> paid/low_cost.
  const mustStayZero =
    options?.strictZero === true || source === undefined || isZeroTierEntry(source);

  const eligible = entries.filter((entry) => {
    if (entry.key === fromKey || !entry.visible) return false;
    if (entry.inCooldown || cooldownKeys.has(entry.key)) return false;
    if (entry.tier === "broken" || entry.providerCategory === "billable_router") return false;
    if (blockedProviders.has(entry.providerID)) return false;
    if (mustStayZero && !isZeroTierEntry(entry)) return false;
    if (
      !mustStayZero &&
      source !== undefined &&
      entry.effectiveCostPerMillion > source.effectiveCostPerMillion
    ) {
      return false;
    }
    return true;
  });

  if (eligible.length === 0) return null;

  if (source !== undefined) {
    const sameFamily = eligible.filter((entry) => entry.familyID === source.familyID);
    if (sameFamily.length > 0) {
      sameFamily.sort((a, b) => {
        const diffA = a.providerID !== source.providerID ? 0 : 1;
        const diffB = b.providerID !== source.providerID ? 0 : 1;
        return diffA - diffB || compareEntries(a, b, "price_asc");
      });
      return sameFamily[0] ?? null;
    }
    if (source.supportsTools === true) {
      const toolCapable = eligible.filter((entry) => entry.supportsTools !== false);
      if (toolCapable.length > 0) {
        toolCapable.sort((a, b) => compareEntries(a, b, "price_asc"));
        return toolCapable[0] ?? null;
      }
    }
  }

  eligible.sort((a, b) => compareEntries(a, b, "price_asc"));
  return eligible[0] ?? null;
}
