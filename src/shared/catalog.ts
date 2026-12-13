import type {
  CatalogEntry,
  CatalogGroup,
  CooldownEntry,
  FamilyMeta,
  GroupByAxis,
  ModelCostTier,
  ModelTier,
  PriceCeiling,
  ProviderMeta,
  RawModelInput,
  SortAxis,
  ZeroPolicy,
} from "./types.ts";

export interface ExtractedModelCost {
  readonly hasCostData: boolean;
  readonly input: number;
  readonly output: number;
  readonly effective: number;
  readonly isZeroCost: boolean;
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

const ROUTE_SUFFIX_RE = /:(free|exacto|extended|thinking|nitro|floor|beta)$/i;
const DATE_SUFFIX_RE = /[-_](20\d{2}[-_]?\d{2}[-_]?\d{2}|\d{4})$/;
const QUANT_SUFFIX_RE = /[-_](fp8|bf16|fp16|int8|int4|q4[_a-z0-9]*|q8[_a-z0-9]*)$/i;
const MULTI_SEP_RE = /[\s_.]+/g;
const MULTI_DASH_RE = /-+/g;
const NON_SLUG_RE = /[^a-z0-9-]/g;

function normalizeSlug(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return "unknown";
  }

  const withoutAt = trimmed.split("@")[0] ?? trimmed;
  const segments = withoutAt.split("/").filter((part) => part.length > 0);
  const tail = segments[segments.length - 1] ?? withoutAt;

  let cleaned = tail.toLowerCase();
  cleaned = cleaned.replace(ROUTE_SUFFIX_RE, "");
  cleaned = cleaned.replace(QUANT_SUFFIX_RE, "");
  cleaned = cleaned.replace(DATE_SUFFIX_RE, "");
  cleaned = cleaned.replace(MULTI_SEP_RE, "-");
  cleaned = cleaned.replace(NON_SLUG_RE, "-");
  cleaned = cleaned.replace(MULTI_DASH_RE, "-");
  cleaned = cleaned.replace(/^-+|-+$/g, "");

  return cleaned.length > 0 ? cleaned : "unknown";
}

export function buildCatalogKey(providerID: string, modelID: string): string {
  return `${providerID}/${modelID}`;
}

export function findProviderMeta(
  providerID: string,
  modelID: string,
  providers?: readonly ProviderMeta[],
): ProviderMeta | undefined {
  if (providers === undefined || providers.length === 0) {
    return undefined;
  }

  const fullKey = buildCatalogKey(providerID, modelID).toLowerCase();
  const provKey = providerID.toLowerCase();

  for (const provider of providers) {
    if (provider.id.toLowerCase() === fullKey) {
      return provider;
    }
    for (const alias of provider.aliases) {
      if (alias.toLowerCase() === fullKey) {
        return provider;
      }
    }
  }

  for (const provider of providers) {
    if (provider.id.toLowerCase() === provKey) {
      return provider;
    }
    for (const alias of provider.aliases) {
      if (alias.toLowerCase() === provKey) {
        return provider;
      }
    }
  }

  return undefined;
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
        if (normalizeSlug(family.id) === candidate) {
          return family.id;
        }
        for (const alias of family.aliases) {
          if (normalizeSlug(alias) === candidate) {
            return family.id;
          }
        }
      }
    }
  }

  return candidates[0] ?? "unknown";
}

export function isFreePromotion(model: RawModelInput): boolean {
  return model.experimental?.promotion?.factor === 0;
}

export function extractModelCost(cost?: readonly ModelCostTier[]): ExtractedModelCost {
  if (cost === undefined || cost.length === 0) {
    return {
      hasCostData: false,
      input: 0,
      output: 0,
      effective: 0,
      isZeroCost: false,
    };
  }

  const baseTier =
    cost.find(
      (entry) =>
        (entry.tier === undefined || entry.tier.size === 0) &&
        (entry.contextOver === undefined || entry.contextOver === 0),
    ) ?? cost[0];

  if (baseTier === undefined) {
    return {
      hasCostData: false,
      input: 0,
      output: 0,
      effective: 0,
      isZeroCost: false,
    };
  }

  const input = Math.max(0, baseTier.input);
  const output = Math.max(0, baseTier.output);
  const effective = Math.max(input, output);
  const isZeroCost = cost.every((entry) => entry.input <= 0 && entry.output <= 0);

  return {
    hasCostData: true,
    input,
    output,
    effective,
    isZeroCost,
  };
}

export function parsePriceCeiling(ceiling: PriceCeiling): number | null {
  if (ceiling === "off") {
    return null;
  }
  const parsed = Number.parseFloat(ceiling);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function classifyTier(
  model: RawModelInput,
  providerMeta?: ProviderMeta,
): ModelTier {
  if (
    providerMeta?.status === "broken" ||
    providerMeta?.category === "broken_trap" ||
    providerMeta?.status === "discontinued" ||
    providerMeta?.category === "discontinued_trap" ||
    model.status === "deprecated"
  ) {
    return "broken";
  }

  if (isFreePromotion(model)) {
    return "promo_free";
  }

  if (providerMeta?.category === "free_router") {
    return "free";
  }

  if (providerMeta?.category === "billable_router" || providerMeta?.billableRisk === true) {
    const cost = extractModelCost(model.cost);
    if (cost.hasCostData && cost.effective > 0 && cost.effective <= 0.5) {
      return "low_cost";
    }
    return "paid";
  }

  if (providerMeta?.category === "plan_included") {
    return "plan_included";
  }

  if (providerMeta?.category === "unbilled") {
    return "unbilled";
  }

  if (model.id.toLowerCase().endsWith(":free")) {
    return "free";
  }

  const cost = extractModelCost(model.cost);
  if (cost.hasCostData) {
    if (cost.isZeroCost) {
      return "free";
    }
    if (cost.effective <= 0.5) {
      return "low_cost";
    }
    return "paid";
  }

  if (providerMeta?.zeroEligible === true) {
    return "free";
  }

  return "paid";
}

export function evaluatePolicyVisibility(
  entry: Pick<
    CatalogEntry,
    "key" | "providerID" | "modelID" | "tier" | "isFreePromotion" | "effectiveCostPerMillion"
  >,
  policy: ZeroPolicy,
  providerMeta?: ProviderMeta,
): PolicyVisibilityResult {
  if (!policy.enabled) {
    return { visible: true, reason: "policy_disabled" };
  }

  if (policy.pinnedModels.includes(entry.key)) {
    return { visible: true, reason: "pinned" };
  }

  if (policy.blockedProviders.includes(entry.providerID)) {
    return { visible: false, reason: "blocked_provider" };
  }

  if (
    policy.hideDiscontinued &&
    (providerMeta?.status === "discontinued" || providerMeta?.category === "discontinued_trap")
  ) {
    return { visible: false, reason: "discontinued" };
  }

  if (
    policy.hideBrokenTraps &&
    (entry.tier === "broken" ||
      providerMeta?.status === "broken" ||
      providerMeta?.category === "broken_trap")
  ) {
    return { visible: false, reason: "broken_trap" };
  }

  if (
    policy.hidePrivacyCaveats &&
    providerMeta !== undefined &&
    (providerMeta.caveats.includes("privacy_logging") ||
      providerMeta.caveats.includes("non_commercial"))
  ) {
    return { visible: false, reason: "privacy_caveat" };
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
      if (!policy.hideBillable) {
        return { visible: true, reason: "billable_allowed" };
      }
      const ceiling = parsePriceCeiling(policy.priceCeiling);
      if (ceiling !== null && entry.effectiveCostPerMillion <= ceiling) {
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
  const promoFree = isFreePromotion(model);
  const tier = classifyTier(model, providerMeta);
  const cost = extractModelCost(model.cost);

  const effectiveCost =
    tier === "free" || tier === "promo_free" || tier === "plan_included" || tier === "unbilled"
      ? 0
      : cost.effective;

  const visibility = evaluatePolicyVisibility(
    {
      key,
      providerID: model.providerID,
      modelID: model.id,
      tier,
      isFreePromotion: promoFree,
      effectiveCostPerMillion: effectiveCost,
    },
    policy,
    providerMeta,
  );

  const activeCooldown =
    options?.cooldown !== undefined && options.cooldown.expiresAt > now
      ? options.cooldown
      : undefined;

  const caveats: string[] = [];
  if (providerMeta !== undefined) {
    for (const caveat of providerMeta.caveats) {
      caveats.push(caveat);
    }
  }
  if (promoFree) {
    const until = model.experimental?.promotion?.until;
    caveats.push(until !== undefined ? `promo_until:${until}` : "promo_free");
  }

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
    effectiveCostPerMillion: effectiveCost,
    contextLimit: model.contextLimit ?? 0,
    outputLimit: model.outputLimit ?? 0,
    ...(model.releaseDate !== undefined ? { releaseDate: model.releaseDate } : {}),
    capabilities: model.capabilities !== undefined ? [...model.capabilities] : [],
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
    case "release_desc": {
      const aDate = a.releaseDate ?? "";
      const bDate = b.releaseDate ?? "";
      return bDate.localeCompare(aDate) || b.contextLimit - a.contextLimit;
    }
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
      return (
        a.lowestEffectiveCost - b.lowestEffectiveCost ||
        b.bestContextLimit - a.bestContextLimit
      );
    case "name_asc":
    case "model_id_asc":
      return a.label.localeCompare(b.label);
    case "release_desc": {
      const aDate = a.entries[0]?.releaseDate ?? "";
      const bDate = b.entries[0]?.releaseDate ?? "";
      return bDate.localeCompare(aDate) || b.bestContextLimit - a.bestContextLimit;
    }
  }
}

export function groupAndSortCatalog(
  entries: readonly CatalogEntry[],
  groupBy: GroupByAxis,
  sortBy: SortAxis,
): readonly CatalogGroup[] {
  const buckets = new Map<string, { label: string; items: CatalogEntry[] }>();

  for (const entry of entries) {
    let id: string;
    let label: string;
    switch (groupBy) {
      case "family":
        id = entry.familyID;
        label = entry.familyID;
        break;
      case "exact_model":
        id = entry.modelID;
        label = entry.modelID;
        break;
      case "provider":
        id = entry.providerID;
        label = entry.providerID;
        break;
      case "flat":
        id = "all";
        label = "All Models";
        break;
    }

    const existing = buckets.get(id);
    if (existing !== undefined) {
      existing.items.push(entry);
    } else {
      buckets.set(id, { label, items: [entry] });
    }
  }

  const groups: CatalogGroup[] = [];
  for (const [id, bucket] of buckets) {
    const sortedEntries = [...bucket.items].sort((a, b) => compareEntries(a, b, sortBy));
    let bestContextLimit = 0;
    let lowestEffectiveCost = Number.POSITIVE_INFINITY;
    for (const item of sortedEntries) {
      if (item.contextLimit > bestContextLimit) {
        bestContextLimit = item.contextLimit;
      }
      if (item.effectiveCostPerMillion < lowestEffectiveCost) {
        lowestEffectiveCost = item.effectiveCostPerMillion;
      }
    }

    groups.push({
      id,
      label: bucket.label,
      axis: groupBy,
      poolSize: sortedEntries.length,
      bestContextLimit,
      lowestEffectiveCost: Number.isFinite(lowestEffectiveCost) ? lowestEffectiveCost : 0,
      entries: sortedEntries,
    });
  }

  groups.sort((a, b) => compareGroups(a, b, sortBy));
  return groups;
}

export function selectFailoverCandidate(
  entries: readonly CatalogEntry[],
  fromKey: string,
  cooldownKeys: ReadonlySet<string>,
): CatalogEntry | null {
  const source = entries.find((entry) => entry.key === fromKey);
  const eligible = entries.filter(
    (entry) =>
      entry.key !== fromKey &&
      entry.visible &&
      !entry.inCooldown &&
      !cooldownKeys.has(entry.key) &&
      entry.tier !== "broken",
  );

  if (eligible.length === 0) {
    return null;
  }

  if (source !== undefined) {
    const sameFamily = eligible.filter((entry) => entry.familyID === source.familyID);
    if (sameFamily.length > 0) {
      sameFamily.sort((a, b) => compareEntries(a, b, "price_asc"));
      return sameFamily[0] ?? null;
    }
  }

  eligible.sort((a, b) => compareEntries(a, b, "price_asc"));
  return eligible[0] ?? null;
}
