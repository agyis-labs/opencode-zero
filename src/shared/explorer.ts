import {
  hasPrivacyOrRestrictionCaveat,
  isZeroTierEntry,
  normalizeFamilyId,
} from "./catalog.ts";
import type {
  CatalogEntry,
  CatalogGroup,
  ExplorerFacets,
  ExplorerFacetTag,
  FamilyMeta,
  GroupByAxis,
  ProviderMeta,
  SortAxis,
} from "./types.ts";

export const CONTEXT_THRESHOLD_256K = 256_000;
export const CONTEXT_THRESHOLD_1M = 1_000_000;
export const ULTRA_CHEAP_FACET_CEILING = 0.1;

export interface ExplorerQuery {
  readonly groupBy?: GroupByAxis | undefined;
  readonly sortBy?: SortAxis | undefined;
  readonly includeHidden?: boolean | undefined;
  readonly search?: string | undefined;
  readonly providerID?: string | undefined;
  readonly facets?: ExplorerFacets | undefined;
  readonly facetTags?: readonly ExplorerFacetTag[] | undefined;
  readonly families?: readonly FamilyMeta[] | undefined;
  readonly providers?: readonly ProviderMeta[] | undefined;
}

export interface ExplorerResult {
  readonly totalModels: number;
  readonly visibleModels: number;
  readonly matchedModels: number;
  readonly groupBy: GroupByAxis;
  readonly sortBy: SortAxis;
  readonly groups: readonly CatalogGroup[];
}

const ROUTE_SUFFIX_RE = /:(free|exacto|extended|thinking|nitro|floor|beta|online)$/i;
const QUANT_SUFFIX_RE = /[-_](fp8|bf16|fp16|int8|int4|awq|gptq|gguf|q4[_a-z0-9]*|q8[_a-z0-9]*)$/i;
const DATE_SUFFIX_RE = /[-_](20\d{2}[-_]?\d{2}[-_]?\d{2}|\d{4})$/;
const PREVIEW_SUFFIX_RE = /[-_](preview|exp|experimental|latest|beta|alpha|v\d+(?:\.\d+)?)$/i;
const LEADING_PREFIX_RE = /^(?:accounts\/[^/]+\/models\/|models\/|providers\/[^/]+\/)/i;
const MULTI_SEP_RE = /[\s_]+/g;
const NON_ID_RE = /[^a-z0-9.-]/g;
const MULTI_DASH_RE = /-+/g;

const VERSION_ALIAS_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bqwen(\d)/g, "qwen-$1"],
  [/\bgemma(\d)/g, "gemma-$1"],
  [/\bllama(\d)/g, "llama-$1"],
  [/\bglm(\d)/g, "glm-$1"],
  [/\bphi(\d)/g, "phi-$1"],
  [/\bdeepseek-v(\d)-(\d)\b/g, "deepseek-v$1.$2"],
  [/\bnemotron-(\d)-(\d)\b/g, "nemotron-$1.$2"],
  [/\bglm-(\d)-(\d)\b/g, "glm-$1.$2"],
  [/\bstep-(\d)-(\d)\b/g, "step-$1.$2"],
  [/\bllama-(\d)-(\d)\b/g, "llama-$1.$2"],
  [/\bqwen-(\d)-(\d)\b/g, "qwen-$1.$2"],
  [/\bgranite-(\d)-(\d)\b/g, "granite-$1.$2"],
  [/\bmistral-small-(\d)-(\d)\b/g, "mistral-small-$1.$2"],
];

function canonicalizeSlug(raw: string, stripPreview: boolean): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return "unknown";
  }

  const withoutLeading = trimmed.replace(LEADING_PREFIX_RE, "");
  const withoutAt = withoutLeading.split("@")[0] ?? withoutLeading;
  const segments = withoutAt.split("/").filter((part) => part.length > 0);
  const tail = segments[segments.length - 1] ?? withoutAt;

  let cleaned = tail.toLowerCase();
  cleaned = cleaned.replace(ROUTE_SUFFIX_RE, "");
  cleaned = cleaned.replace(QUANT_SUFFIX_RE, "");
  cleaned = cleaned.replace(DATE_SUFFIX_RE, "");
  if (stripPreview) {
    cleaned = cleaned.replace(PREVIEW_SUFFIX_RE, "");
    cleaned = cleaned.replace(DATE_SUFFIX_RE, "");
  }
  cleaned = cleaned.replace(MULTI_SEP_RE, "-");
  cleaned = cleaned.replace(NON_ID_RE, "-");
  cleaned = cleaned.replace(MULTI_DASH_RE, "-");
  cleaned = cleaned.replace(/^-+|-+$/g, "");

  for (const [pattern, replacement] of VERSION_ALIAS_PATTERNS) {
    cleaned = cleaned.replace(pattern, replacement);
  }

  return cleaned.length > 0 ? cleaned : "unknown";
}

function matchFamilyByHeuristics(
  candidate: string,
  families: readonly FamilyMeta[],
): string | undefined {
  const flatCandidate = candidate.replace(/\./g, "-");
  for (const family of families) {
    const familyCanon = canonicalizeSlug(family.id, false);
    if (familyCanon === candidate || familyCanon.replace(/\./g, "-") === flatCandidate) {
      return family.id;
    }
    for (const alias of family.aliases) {
      const aliasCanon = canonicalizeSlug(alias, false);
      if (aliasCanon === candidate || aliasCanon.replace(/\./g, "-") === flatCandidate) {
        return family.id;
      }
    }
  }

  // Prefix / instruct-suffix fallback match for long provider-qualified model IDs.
  const strippedCandidate = candidate
    .replace(/-instruct$/, "")
    .replace(/-chat$/, "")
    .replace(/-it$/, "");
  for (const family of families) {
    const familyBase = canonicalizeSlug(family.id, true)
      .replace(/-instruct$/, "")
      .replace(/-chat$/, "")
      .replace(/-it$/, "");
    if (familyBase.length >= 5 && familyBase === strippedCandidate) {
      return family.id;
    }
  }

  return undefined;
}

/**
 * Heuristic model.family / modelID normalizer that reconciles vendor prefixes,
 * quantization suffixes, date snapshots, dot/dash version drift, and routing tags
 * against the curated family registry.
 */
export function normalizeHeuristicFamilyId(
  modelID: string,
  explicitFamily?: string,
  families?: readonly FamilyMeta[],
): string {
  const candidates: string[] = [];
  if (explicitFamily !== undefined && explicitFamily.trim().length > 0) {
    candidates.push(canonicalizeSlug(explicitFamily, false));
    candidates.push(canonicalizeSlug(explicitFamily, true));
  }
  candidates.push(canonicalizeSlug(modelID, false));
  candidates.push(canonicalizeSlug(modelID, true));

  if (families !== undefined && families.length > 0) {
    for (const candidate of candidates) {
      const matched = matchFamilyByHeuristics(candidate, families);
      if (matched !== undefined) {
        return matched;
      }
    }
  }

  const baseNormalized = normalizeFamilyId(modelID, explicitFamily, families);
  if (baseNormalized !== "unknown") {
    const canon = canonicalizeSlug(explicitFamily?.trim() ? explicitFamily : modelID, false);
    if (families !== undefined && families.some((f) => f.id === baseNormalized)) {
      return baseNormalized;
    }
    return canon !== "unknown" ? canon : baseNormalized;
  }

  return candidates[0] ?? "unknown";
}

/**
 * Extracts a normalized exact-model slug (stripping provider prefixes and routing suffixes
 * like `:free` so identical models across providers group together under `exact_model`).
 */
export function extractExactModelSlug(modelID: string): string {
  const trimmed = modelID.trim();
  if (trimmed.length === 0) {
    return "unknown";
  }
  const withoutLeading = trimmed.replace(LEADING_PREFIX_RE, "");
  const withoutAt = withoutLeading.split("@")[0] ?? withoutLeading;
  const segments = withoutAt.split("/").filter((part) => part.length > 0);
  const tail = segments[segments.length - 1] ?? withoutAt;
  const stripped = tail.toLowerCase().replace(ROUTE_SUFFIX_RE, "").trim();
  return stripped.length > 0 ? stripped : "unknown";
}

export function facetsFromTags(tags?: readonly ExplorerFacetTag[]): ExplorerFacets {
  if (tags === undefined || tags.length === 0) {
    return {};
  }
  const set = new Set<ExplorerFacetTag>(tags);
  return {
    ...(set.has("tools") ? { tools: true } : {}),
    ...(set.has("vision") ? { vision: true } : {}),
    ...(set.has("reasoning") ? { reasoning: true } : {}),
    ...(set.has("context_256k") ? { minContext256k: true } : {}),
    ...(set.has("context_1m") ? { minContext1m: true } : {}),
    ...(set.has("zero_only") ? { zeroOnly: true } : {}),
    ...(set.has("include_sandboxes") ? { includeSandboxes: true } : {}),
    ...(set.has("include_caveats") ? { includeCaveats: true } : {}),
    ...(set.has("max_0_10") ? { maxCost010: true } : {}),
  };
}

function mergeFacets(
  facets?: ExplorerFacets,
  facetTags?: readonly ExplorerFacetTag[],
): ExplorerFacets {
  const fromTags = facetsFromTags(facetTags);
  if (facets === undefined) {
    return fromTags;
  }
  return {
    ...fromTags,
    ...facets,
  };
}

function isSandboxEntry(entry: CatalogEntry): boolean {
  return (
    entry.providerCategory === "free_sandbox" ||
    (entry.badges?.includes("free_sandbox") ?? false)
  );
}

function hasCaveats(entry: CatalogEntry): boolean {
  return hasPrivacyOrRestrictionCaveat(entry.caveats);
}

export function matchesExplorerFacets(
  entry: CatalogEntry,
  facets: ExplorerFacets,
): boolean {
  if (facets.tools === true) {
    const hasTools =
      entry.supportsTools === true ||
      entry.capabilities.includes("tool_use") ||
      entry.capabilities.includes("tools");
    if (!hasTools) return false;
  }

  if (facets.vision === true && !entry.capabilities.includes("vision")) {
    return false;
  }

  if (facets.reasoning === true && !entry.capabilities.includes("reasoning")) {
    return false;
  }

  if (facets.minContext256k === true && entry.contextLimit < CONTEXT_THRESHOLD_256K) {
    return false;
  }

  if (facets.minContext1m === true && entry.contextLimit < CONTEXT_THRESHOLD_1M) {
    return false;
  }

  if (facets.zeroOnly === true && !isZeroTierEntry(entry)) {
    return false;
  }

  if (facets.includeSandboxes === false && isSandboxEntry(entry)) {
    return false;
  }

  if (facets.includeCaveats === false && hasCaveats(entry)) {
    return false;
  }

  if (facets.maxCost010 === true) {
    if (entry.tier === "broken" || entry.providerCategory === "billable_router") {
      return false;
    }
    if (entry.effectiveCostPerMillion > ULTRA_CHEAP_FACET_CEILING) {
      return false;
    }
  }

  return true;
}

export function filterCatalogByFacets(
  entries: readonly CatalogEntry[],
  facets: ExplorerFacets,
  options?: {
    readonly includeHidden?: boolean | undefined;
    readonly search?: string | undefined;
    readonly providerID?: string | undefined;
  },
): CatalogEntry[] {
  const includeHidden = options?.includeHidden ?? false;
  const search = options?.search?.trim().toLowerCase();
  const providerID = options?.providerID?.trim().toLowerCase();

  const results: CatalogEntry[] = [];
  for (const entry of entries) {
    if (!includeHidden && !entry.visible) {
      const optInSandbox =
        facets.includeSandboxes === true && entry.visibilityReason === "sandbox_excluded";
      const optInCaveat =
        facets.includeCaveats === true && entry.visibilityReason === "privacy_caveat";
      if (!optInSandbox && !optInCaveat) {
        continue;
      }
    }

    if (providerID !== undefined && providerID.length > 0 && entry.providerID.toLowerCase() !== providerID) {
      continue;
    }

    if (search !== undefined && search.length > 0) {
      const haystack = [
        entry.key,
        entry.name,
        entry.familyID,
        entry.providerID,
        entry.modelID,
        ...entry.capabilities,
        ...(entry.badges ?? []),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(search)) {
        continue;
      }
    }

    if (!matchesExplorerFacets(entry, facets)) {
      continue;
    }

    results.push(entry);
  }

  return results;
}

export function compareCatalogEntries(a: CatalogEntry, b: CatalogEntry, sortBy: SortAxis): number {
  switch (sortBy) {
    case "context_desc":
      return b.contextLimit - a.contextLimit || a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
    case "context_asc":
      return a.contextLimit - b.contextLimit || a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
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
      return bDate.localeCompare(aDate) || b.contextLimit - a.contextLimit || a.name.localeCompare(b.name);
    }
    case "pool_size_desc":
      return b.contextLimit - a.contextLimit || a.name.localeCompare(b.name);
  }
}

function newestReleaseDate(entries: readonly CatalogEntry[]): string {
  let latest = "";
  for (const entry of entries) {
    if (entry.releaseDate !== undefined && entry.releaseDate > latest) {
      latest = entry.releaseDate;
    }
  }
  return latest;
}

export function compareCatalogGroups(a: CatalogGroup, b: CatalogGroup, sortBy: SortAxis): number {
  switch (sortBy) {
    case "pool_size_desc":
      return (
        b.poolSize - a.poolSize ||
        b.bestContextLimit - a.bestContextLimit ||
        a.label.localeCompare(b.label)
      );
    case "context_desc":
      return b.bestContextLimit - a.bestContextLimit || a.label.localeCompare(b.label);
    case "context_asc":
      return a.bestContextLimit - b.bestContextLimit || a.label.localeCompare(b.label);
    case "price_asc":
      return (
        a.lowestEffectiveCost - b.lowestEffectiveCost ||
        b.bestContextLimit - a.bestContextLimit ||
        a.label.localeCompare(b.label)
      );
    case "name_asc":
      return a.label.localeCompare(b.label) || a.id.localeCompare(b.id);
    case "model_id_asc": {
      const aModel = a.entries[0]?.modelID ?? a.id;
      const bModel = b.entries[0]?.modelID ?? b.id;
      return aModel.localeCompare(bModel) || a.label.localeCompare(b.label);
    }
    case "release_desc": {
      const aDate = newestReleaseDate(a.entries);
      const bDate = newestReleaseDate(b.entries);
      return bDate.localeCompare(aDate) || b.bestContextLimit - a.bestContextLimit || a.label.localeCompare(b.label);
    }
  }
}

export function groupAndSortExplorerEntries(
  entries: readonly CatalogEntry[],
  groupBy: GroupByAxis,
  sortBy: SortAxis,
  metadata?: {
    readonly families?: readonly FamilyMeta[] | undefined;
    readonly providers?: readonly ProviderMeta[] | undefined;
  },
): readonly CatalogGroup[] {
  const familyLabels = new Map<string, string>();
  if (metadata?.families !== undefined) {
    for (const family of metadata.families) {
      familyLabels.set(family.id, family.displayName);
    }
  }

  const providerLabels = new Map<string, string>();
  if (metadata?.providers !== undefined) {
    for (const provider of metadata.providers) {
      providerLabels.set(provider.id.toLowerCase(), provider.name);
    }
  }

  const buckets = new Map<string, { label: string; items: CatalogEntry[] }>();

  for (const entry of entries) {
    let id: string;
    let label: string;
    switch (groupBy) {
      case "family":
        id = entry.familyID;
        label = familyLabels.get(entry.familyID) ?? entry.familyID;
        break;
      case "exact_model":
        id = extractExactModelSlug(entry.modelID);
        label = id;
        break;
      case "provider":
        id = entry.providerID;
        label = providerLabels.get(entry.providerID.toLowerCase()) ?? entry.providerID;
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
    const sortedEntries = [...bucket.items].sort((a, b) => compareCatalogEntries(a, b, sortBy));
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

  groups.sort((a, b) => compareCatalogGroups(a, b, sortBy));
  return groups;
}

export function exploreCatalog(
  allEntries: readonly CatalogEntry[],
  query: ExplorerQuery = {},
): ExplorerResult {
  const groupBy = query.groupBy ?? "family";
  const sortBy = query.sortBy ?? "context_desc";
  const facets = mergeFacets(query.facets, query.facetTags);

  let visibleModels = 0;
  for (const entry of allEntries) {
    if (entry.visible) {
      visibleModels += 1;
    }
  }

  const filtered = filterCatalogByFacets(allEntries, facets, {
    includeHidden: query.includeHidden,
    search: query.search,
    providerID: query.providerID,
  });

  const groups = groupAndSortExplorerEntries(filtered, groupBy, sortBy, {
    families: query.families,
    providers: query.providers,
  });

  return {
    totalModels: allEntries.length,
    visibleModels,
    matchedModels: filtered.length,
    groupBy,
    sortBy,
    groups,
  };
}
