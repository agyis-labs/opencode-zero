import { describe, expect, test } from "bun:test";
import { normalizeCatalogEntry } from "../src/shared/catalog.ts";
import {
  CONTEXT_THRESHOLD_1M,
  CONTEXT_THRESHOLD_256K,
  exploreCatalog,
  extractExactModelSlug,
  facetsFromTags,
  matchesExplorerFacets,
  normalizeHeuristicFamilyId,
  ULTRA_CHEAP_FACET_CEILING,
} from "../src/shared/explorer.ts";
import {
  DEFAULT_ZERO_POLICY,
  type CatalogEntry,
  type FamilyMeta,
  type ProviderMeta,
  type RawModelInput,
  type SortAxis,
} from "../src/shared/types.ts";

const SAMPLE_FAMILIES: readonly FamilyMeta[] = [
  {
    id: "qwen-3-coder",
    displayName: "Qwen 3 Coder",
    vendor: "Alibaba",
    aliases: ["qwen3-coder-480b", "qwen-3-coder-instruct"],
    capabilities: ["code", "tool_use", "long_context"],
    contextWindow: 262_144,
    releaseDate: "2026-01-20",
    openWeights: true,
  },
  {
    id: "deepseek-v3.2",
    displayName: "DeepSeek V3.2",
    vendor: "DeepSeek",
    aliases: ["deepseek-v3-2", "deepseek-chat-v3.2"],
    capabilities: ["chat", "code", "reasoning", "tool_use"],
    contextWindow: 128_000,
    releaseDate: "2026-03-01",
    openWeights: true,
  },
  {
    id: "gemma-3-27b",
    displayName: "Gemma 3 27B",
    vendor: "Google",
    aliases: ["gemma3-27b-it", "gemma-3-27b-it"],
    capabilities: ["chat", "vision", "tool_use"],
    contextWindow: 1_048_576,
    releaseDate: "2025-11-10",
    openWeights: true,
  },
];

const SAMPLE_PROVIDERS: readonly ProviderMeta[] = [
  {
    id: "openrouter",
    name: "OpenRouter",
    category: "free_router",
    status: "active",
    zeroEligible: true,
    billableRisk: false,
    aliases: [],
    caveats: [],
    notes: "OpenRouter free models",
  },
  {
    id: "google-ai-studio",
    name: "Google AI Studio",
    category: "free_sandbox",
    status: "caveated",
    zeroEligible: true,
    billableRisk: false,
    aliases: [],
    caveats: ["privacy_logging"],
    notes: "Free sandbox with logging caveat",
  },
  {
    id: "deepinfra",
    name: "DeepInfra",
    category: "unbilled",
    status: "active",
    zeroEligible: false,
    billableRisk: true,
    aliases: [],
    caveats: [],
    notes: "Low-cost inference provider",
  },
];

function makeEntry(
  raw: RawModelInput,
  policyOverrides: Partial<typeof DEFAULT_ZERO_POLICY> = {},
): CatalogEntry {
  return normalizeCatalogEntry(
    raw,
    { ...DEFAULT_ZERO_POLICY, ...policyOverrides },
    { providers: SAMPLE_PROVIDERS, families: SAMPLE_FAMILIES },
  );
}

function buildSampleCatalog(): readonly CatalogEntry[] {
  return [
    makeEntry({
      providerID: "openrouter",
      id: "qwen/qwen3-coder-480b:free",
      name: "Qwen3 Coder 480B Free",
      contextLimit: 262_144,
      releaseDate: "2026-01-20",
      cost: [{ input: 0, output: 0 }],
      supportsTools: true,
      capabilities: ["tool_use", "code"],
    }),
    makeEntry({
      providerID: "google-ai-studio",
      id: "qwen3-coder-480b",
      name: "Qwen3 Coder Sandbox",
      contextLimit: 512_000,
      releaseDate: "2026-02-01",
      cost: [{ input: 0, output: 0 }],
      supportsTools: true,
      capabilities: ["tool_use", "code"],
    }),
    makeEntry({
      providerID: "openrouter",
      id: "deepseek/deepseek-v3-2:free",
      name: "DeepSeek V3.2 Free",
      contextLimit: 128_000,
      releaseDate: "2026-03-01",
      cost: [{ input: 0, output: 0 }],
      supportsTools: true,
      supportsReasoning: true,
      capabilities: ["tool_use", "reasoning"],
    }),
    makeEntry({
      providerID: "google-ai-studio",
      id: "gemma-3-27b-it",
      name: "Gemma 3 27B Vision",
      contextLimit: 1_048_576,
      releaseDate: "2025-11-10",
      cost: [{ input: 0, output: 0 }],
      supportsTools: false,
      supportsVision: true,
      capabilities: ["vision"],
    }, { requireTools: false }),
    makeEntry(
      {
        providerID: "deepinfra",
        id: "deepseek-v3-2-cheap",
        name: "DeepSeek V3.2 Ultra-Cheap",
        contextLimit: 128_000,
        releaseDate: "2026-03-05",
        cost: [{ input: 0.04, output: 0.08 }],
        supportsTools: true,
        supportsReasoning: true,
        capabilities: ["tool_use", "reasoning"],
      },
      { priceCeiling: "0.10" },
    ),
    makeEntry(
      {
        providerID: "deepinfra",
        id: "expensive-model",
        name: "Expensive Model",
        contextLimit: 256_000,
        releaseDate: "2026-04-01",
        cost: [{ input: 0.5, output: 1.5 }],
        supportsTools: true,
        capabilities: ["tool_use"],
      },
      { hideBillable: false },
    ),
  ];
}

describe("Pillar 2: Multi-Axis Grouping (family, exact_model, provider, flat)", () => {
  test("groups by family with curated displayName and poolSize", () => {
    const entries = buildSampleCatalog();
    const result = exploreCatalog(entries, {
      groupBy: "family",
      sortBy: "pool_size_desc",
      families: SAMPLE_FAMILIES,
    });

    expect(result.groupBy).toBe("family");
    expect(result.totalModels).toBe(6);
    expect(result.visibleModels).toBe(6);
    expect(result.matchedModels).toBe(6);

    const qwenGroup = result.groups.find((g) => g.id === "qwen-3-coder");
    expect(qwenGroup).toBeDefined();
    expect(qwenGroup?.label).toBe("Qwen 3 Coder");
    expect(qwenGroup?.poolSize).toBe(2);
    expect(qwenGroup?.bestContextLimit).toBe(512_000);
  });

  test("groups by exact_model stripping provider prefix and :free routing suffix", () => {
    const entries = buildSampleCatalog();
    const result = exploreCatalog(entries, { groupBy: "exact_model" });
    const qwenExact = result.groups.find((g) => g.id === "qwen3-coder-480b");
    expect(qwenExact).toBeDefined();
    expect(qwenExact?.poolSize).toBe(2);
    expect(qwenExact?.entries.map((e) => e.providerID).sort()).toEqual([
      "google-ai-studio",
      "openrouter",
    ]);
  });

  test("groups by provider with curated provider display names", () => {
    const entries = buildSampleCatalog();
    const result = exploreCatalog(entries, {
      groupBy: "provider",
      providers: SAMPLE_PROVIDERS,
    });
    const labels = result.groups.map((g) => g.label).sort();
    expect(labels).toEqual(["DeepInfra", "Google AI Studio", "OpenRouter"]);
  });

  test("groups into single flat bucket under groupBy: flat", () => {
    const entries = buildSampleCatalog();
    const result = exploreCatalog(entries, { groupBy: "flat" });
    expect(result.groups.length).toBe(1);
    expect(result.groups[0]?.id).toBe("all");
    expect(result.groups[0]?.label).toBe("All Models");
    expect(result.groups[0]?.poolSize).toBe(6);
  });
});

describe("Pillar 2: All 7 Sort Axes", () => {
  test("verifies deterministic ordering across all 7 sort axes", () => {
    const entries = buildSampleCatalog();
    const axes: readonly SortAxis[] = [
      "context_desc",
      "context_asc",
      "name_asc",
      "model_id_asc",
      "price_asc",
      "release_desc",
      "pool_size_desc",
    ];

    for (const sortBy of axes) {
      const flat = exploreCatalog(entries, { groupBy: "flat", sortBy });
      expect(flat.sortBy).toBe(sortBy);
      expect(flat.groups[0]?.entries.length).toBe(6);
    }

    const byCtxDesc = exploreCatalog(entries, { groupBy: "flat", sortBy: "context_desc" }).groups[0]?.entries ?? [];
    expect(byCtxDesc[0]?.contextLimit).toBe(1_048_576);
    expect(byCtxDesc[byCtxDesc.length - 1]?.contextLimit).toBe(128_000);

    const byCtxAsc = exploreCatalog(entries, { groupBy: "flat", sortBy: "context_asc" }).groups[0]?.entries ?? [];
    expect(byCtxAsc[0]?.contextLimit).toBe(128_000);
    expect(byCtxAsc[byCtxAsc.length - 1]?.contextLimit).toBe(1_048_576);

    const byNameAsc = exploreCatalog(entries, { groupBy: "flat", sortBy: "name_asc" }).groups[0]?.entries ?? [];
    expect(byNameAsc.map((e) => e.name)).toEqual(
      [...byNameAsc.map((e) => e.name)].sort((a, b) => a.localeCompare(b)),
    );

    const byModelIdAsc = exploreCatalog(entries, { groupBy: "flat", sortBy: "model_id_asc" }).groups[0]?.entries ?? [];
    expect(byModelIdAsc.map((e) => e.modelID)).toEqual(
      [...byModelIdAsc.map((e) => e.modelID)].sort((a, b) => a.localeCompare(b)),
    );

    const byPriceAsc = exploreCatalog(entries, { groupBy: "flat", sortBy: "price_asc" }).groups[0]?.entries ?? [];
    expect(byPriceAsc[0]?.effectiveCostPerMillion).toBe(0);
    expect(byPriceAsc[byPriceAsc.length - 1]?.effectiveCostPerMillion).toBe(1.5);

    const byReleaseDesc = exploreCatalog(entries, { groupBy: "flat", sortBy: "release_desc" }).groups[0]?.entries ?? [];
    expect(byReleaseDesc[0]?.releaseDate).toBe("2026-04-01");
    expect(byReleaseDesc[byReleaseDesc.length - 1]?.releaseDate).toBe("2025-11-10");

    const byPoolDesc = exploreCatalog(entries, { groupBy: "family", sortBy: "pool_size_desc" }).groups;
    expect(byPoolDesc[0]?.poolSize).toBeGreaterThanOrEqual(byPoolDesc[byPoolDesc.length - 1]?.poolSize ?? 0);
  });
});

describe("Pillar 2: All Explorer Facets, Search, and Provider Filters", () => {
  test("filters accurately by tools, vision, reasoning, >=256K, >=1M, zeroOnly, maxCost010", () => {
    const entries = buildSampleCatalog();

    expect(CONTEXT_THRESHOLD_256K).toBe(256_000);
    expect(CONTEXT_THRESHOLD_1M).toBe(1_000_000);
    expect(ULTRA_CHEAP_FACET_CEILING).toBe(0.1);

    const toolsOnly = exploreCatalog(entries, { groupBy: "flat", facetTags: ["tools"] });
    expect(toolsOnly.matchedModels).toBe(5);
    expect(toolsOnly.groups[0]?.entries.every((e) => e.supportsTools === true)).toBe(true);

    const visionOnly = exploreCatalog(entries, { groupBy: "flat", facetTags: ["vision"] });
    expect(visionOnly.matchedModels).toBe(1);
    expect(visionOnly.groups[0]?.entries[0]?.modelID).toBe("gemma-3-27b-it");

    const reasoningOnly = exploreCatalog(entries, { groupBy: "flat", facetTags: ["reasoning"] });
    expect(reasoningOnly.matchedModels).toBe(2);

    const ctx256k = exploreCatalog(entries, { groupBy: "flat", facetTags: ["context_256k"] });
    expect(ctx256k.matchedModels).toBe(4);
    expect(ctx256k.groups[0]?.entries.every((e) => e.contextLimit >= 256_000)).toBe(true);

    const ctx1m = exploreCatalog(entries, { groupBy: "flat", facetTags: ["context_1m"] });
    expect(ctx1m.matchedModels).toBe(1);

    const zeroOnly = exploreCatalog(entries, { groupBy: "flat", facetTags: ["zero_only"] });
    expect(zeroOnly.matchedModels).toBe(4);
    expect(zeroOnly.groups[0]?.entries.every((e) => e.effectiveCostPerMillion === 0)).toBe(true);

    const max010 = exploreCatalog(entries, { groupBy: "flat", facetTags: ["max_0_10"] });
    expect(max010.matchedModels).toBe(5);
    expect(max010.groups[0]?.entries.every((e) => e.effectiveCostPerMillion <= 0.1)).toBe(true);

    // Search + providerID filter
    const searched = exploreCatalog(entries, {
      groupBy: "flat",
      providerID: "openrouter",
      search: "deepseek",
    });
    expect(searched.matchedModels).toBe(1);
    expect(searched.groups[0]?.entries[0]?.key).toBe("openrouter/deepseek/deepseek-v3-2:free");
  });

  test("handles includeSandboxes and includeCaveats opt-in and exclusion semantics", () => {
    const sandboxHidden = makeEntry(
      {
        providerID: "google-ai-studio",
        id: "gemini-sandbox",
        cost: [{ input: 0, output: 0 }],
        supportsTools: true,
      },
      { includeFreeSandboxes: false },
    );
    expect(sandboxHidden.visible).toBe(false);
    expect(sandboxHidden.visibilityReason).toBe("sandbox_excluded");

    const caveatHidden = makeEntry(
      {
        providerID: "google-ai-studio",
        id: "gemini-caveated",
        cost: [{ input: 0, output: 0 }],
        supportsTools: true,
      },
      { hidePrivacyCaveats: true },
    );
    expect(caveatHidden.visible).toBe(false);
    expect(caveatHidden.visibilityReason).toBe("privacy_caveat");

    // Default exploreCatalog hides both
    expect(exploreCatalog([sandboxHidden, caveatHidden]).matchedModels).toBe(0);

    // Opt-in facets reveal their respective hidden entries
    expect(
      exploreCatalog([sandboxHidden, caveatHidden], { facetTags: ["include_sandboxes"] }).matchedModels,
    ).toBe(1);
    expect(
      exploreCatalog([sandboxHidden, caveatHidden], { facetTags: ["include_caveats"] }).matchedModels,
    ).toBe(1);

    // Explicit false facets exclude visible sandbox/caveated entries
    const visibleSandbox = makeEntry({
      providerID: "google-ai-studio",
      id: "gemini-visible",
      cost: [{ input: 0, output: 0 }],
      supportsTools: true,
    });
    expect(matchesExplorerFacets(visibleSandbox, { includeSandboxes: false })).toBe(false);
    expect(matchesExplorerFacets(visibleSandbox, { includeCaveats: false })).toBe(false);

    expect(facetsFromTags(["tools", "vision", "context_256k", "max_0_10"])).toEqual({
      tools: true,
      vision: true,
      minContext256k: true,
      maxCost010: true,
    });
  });
});

describe("Pillar 2: Heuristic Family & Exact-Model Normalization", () => {
  test("normalizes vendor prefixes, quant/date/preview/route suffixes, and version drift", () => {
    expect(
      normalizeHeuristicFamilyId(
        "accounts/fireworks/models/qwen3-coder-480b-20260120-fp8:free",
        undefined,
        SAMPLE_FAMILIES,
      ),
    ).toBe("qwen-3-coder");

    expect(
      normalizeHeuristicFamilyId("deepseek/deepseek-v3-2-preview:thinking", undefined, SAMPLE_FAMILIES),
    ).toBe("deepseek-v3.2");

    expect(
      normalizeHeuristicFamilyId("models/gemma3-27b-it-bf16", undefined, SAMPLE_FAMILIES),
    ).toBe("gemma-3-27b");

    // Unknown model still canonicalizes cleanly
    expect(normalizeHeuristicFamilyId("providers/custom/llama3-70b-20250501-int4:exacto")).toBe(
      "llama-3-70b",
    );

    expect(extractExactModelSlug("accounts/fireworks/models/qwen3-coder-480b:free")).toBe(
      "qwen3-coder-480b",
    );
    expect(extractExactModelSlug("openrouter/google/gemma-3-27b-it:exacto")).toBe("gemma-3-27b-it");
    expect(extractExactModelSlug("   ")).toBe("unknown");
  });
});
