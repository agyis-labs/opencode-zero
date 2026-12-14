import { describe, expect, test } from "bun:test";
import type { Model, Plugin } from "@opencode/plugin";
import type { Schema } from "effect";
import serverPlugin, { toRawModelInput } from "../src/server/index.ts";
import {
  KEY_DEFAULT_MODEL,
  KEY_POLICY,
  parseCooldownEntry,
  parsePluginOptions,
  PolicyStore,
  type ZeroStorageAdapter,
} from "../src/server/policy-store.ts";
import { loadBundledRegistry } from "../src/server/registry-sync.ts";
import {
  classifyTier,
  evaluatePolicyVisibility,
  extractModelCost,
  isFreePromotion,
  normalizeCatalogEntry,
} from "../src/shared/catalog.ts";
import {
  DEFAULT_ZERO_POLICY,
  type ProviderMeta,
  type RawModelInput,
  type ZeroPolicy,
} from "../src/shared/types.ts";

function createMemoryStorage(initial?: Record<string, Schema.Json>): ZeroStorageAdapter & {
  readonly data: Map<string, Schema.Json>;
} {
  const data = new Map<string, Schema.Json>(Object.entries(initial ?? {}));
  return {
    data,
    async get(key: string) {
      return data.get(key);
    },
    async set(key: string, value: Schema.Json) {
      data.set(key, value);
    },
    async remove(key: string) {
      data.delete(key);
    },
    async scan(options?: { readonly prefix?: string; readonly limit?: number }) {
      const prefix = options?.prefix ?? "";
      const limit = options?.limit ?? Number.POSITIVE_INFINITY;
      const entries: Array<{ readonly key: string; readonly value: Schema.Json }> = [];
      for (const [key, value] of data) {
        if (key.startsWith(prefix)) {
          entries.push({ key, value });
          if (entries.length >= limit) break;
        }
      }
      return { entries };
    },
  };
}

function makeProviderMeta(overrides: Partial<ProviderMeta> & Pick<ProviderMeta, "id">): ProviderMeta {
  return {
    name: overrides.id,
    category: "free_sandbox",
    status: "active",
    zeroEligible: true,
    billableRisk: false,
    aliases: [],
    caveats: [],
    notes: "Test provider metadata",
    ...overrides,
  };
}

function makeRawModel(overrides: Partial<RawModelInput> & Pick<RawModelInput, "id" | "providerID">): RawModelInput {
  return {
    name: overrides.id,
    contextLimit: 128_000,
    outputLimit: 8_192,
    supportsTools: true,
    cost: [{ input: 0, output: 0 }],
    ...overrides,
  };
}

describe("Pillar 1: Zero-Bill & Caveat Policy Defaults", () => {
  test("DEFAULT_ZERO_POLICY enforces Strict $0 and Tools Required by default", () => {
    expect(DEFAULT_ZERO_POLICY.enabled).toBe(true);
    expect(DEFAULT_ZERO_POLICY.hideBillable).toBe(true);
    expect(DEFAULT_ZERO_POLICY.requireTools).toBe(true);
    expect(DEFAULT_ZERO_POLICY.includeFreePromos).toBe(true);
    expect(DEFAULT_ZERO_POLICY.includeFreeSandboxes).toBe(true);
    expect(DEFAULT_ZERO_POLICY.includePlanIncluded).toBe(false);
    expect(DEFAULT_ZERO_POLICY.includeUnbilled).toBe(true);
    expect(DEFAULT_ZERO_POLICY.hideBrokenTraps).toBe(true);
    expect(DEFAULT_ZERO_POLICY.hideDiscontinued).toBe(true);
    expect(DEFAULT_ZERO_POLICY.hidePrivacyCaveats).toBe(false);
    expect(DEFAULT_ZERO_POLICY.offlineMode).toBe(false);
    expect(DEFAULT_ZERO_POLICY.priceCeiling).toBe("off");
    expect(DEFAULT_ZERO_POLICY.groupBy).toBe("family");
    expect(DEFAULT_ZERO_POLICY.sortBy).toBe("context_desc");
    expect(DEFAULT_ZERO_POLICY.autoFailoverOn429).toBe(true);
  });

  test("keeps all free routers and hides all billable routers under Strict $0", () => {
    const freeRouters: ReadonlyArray<readonly [string, string]> = [
      ["openrouter", "free"],
      ["kilo-auto", "free"],
      ["kilo", "openrouter/free"],
      ["orcarouter", "free"],
    ];
    for (const [providerID, id] of freeRouters) {
      const entry = normalizeCatalogEntry(
        makeRawModel({ providerID, id, cost: [] }),
        DEFAULT_ZERO_POLICY,
      );
      expect(entry.tier).toBe("free");
      expect(entry.visible).toBe(true);
      expect(entry.visibilityReason).toBe("free");
      expect(entry.providerCategory).toBe("free_router");
      expect(entry.badges).toContain("$0");
      expect(entry.badges).toContain("free_router");
    }

    const billableRouters: ReadonlyArray<readonly [string, string]> = [
      ["openrouter", "auto"],
      ["fusion", "auto"],
      ["pareto-code", "default"],
      ["github-copilot", "auto"],
    ];
    for (const [providerID, id] of billableRouters) {
      const entry = normalizeCatalogEntry(
        makeRawModel({ providerID, id, cost: [{ input: 0.05, output: 0.05 }] }),
        DEFAULT_ZERO_POLICY,
      );
      expect(entry.tier).toBe("paid");
      expect(entry.visible).toBe(false);
      expect(entry.visibilityReason).toBe("billable_router_hidden");
      expect(entry.providerCategory).toBe("billable_router");
    }
  });

  test("hides broken traps (ZenMux web_only, CommandCode Go cli_only_403) and discontinued traps with badges", () => {
    const zenmuxMeta = makeProviderMeta({
      id: "zenmux",
      name: "ZenMux",
      category: "broken_trap",
      status: "broken",
      zeroEligible: false,
      caveats: ["web_only"],
    });
    const commandCodeMeta = makeProviderMeta({
      id: "commandcode-go",
      name: "CommandCode Go",
      category: "broken_trap",
      status: "broken",
      zeroEligible: false,
      caveats: ["cli_only_403"],
    });
    const discontinuedMeta = makeProviderMeta({
      id: "legacy-free",
      name: "Legacy Free",
      category: "discontinued_trap",
      status: "discontinued",
      zeroEligible: false,
      caveats: ["discontinued_free_tier"],
    });

    const zenmuxEntry = normalizeCatalogEntry(
      makeRawModel({ providerID: "zenmux", id: "zen-1" }),
      DEFAULT_ZERO_POLICY,
      { providerMeta: zenmuxMeta },
    );
    expect(zenmuxEntry.tier).toBe("broken");
    expect(zenmuxEntry.visible).toBe(false);
    expect(zenmuxEntry.visibilityReason).toBe("broken_trap");
    expect(zenmuxEntry.badges).toContain("broken_trap");
    expect(zenmuxEntry.badges).toContain("web_only");

    const commandCodeEntry = normalizeCatalogEntry(
      makeRawModel({ providerID: "commandcode-go", id: "go-1" }),
      DEFAULT_ZERO_POLICY,
      { providerMeta: commandCodeMeta },
    );
    expect(commandCodeEntry.visible).toBe(false);
    expect(commandCodeEntry.visibilityReason).toBe("broken_trap");
    expect(commandCodeEntry.badges).toContain("cli_only_403");

    const discontinuedEntry = normalizeCatalogEntry(
      makeRawModel({ providerID: "legacy-free", id: "old-1" }),
      DEFAULT_ZERO_POLICY,
      { providerMeta: discontinuedMeta },
    );
    expect(discontinuedEntry.visible).toBe(false);
    expect(discontinuedEntry.visibilityReason).toBe("discontinued");
    expect(discontinuedEntry.badges).toContain("discontinued_free_tier");

    const revealedPolicy: ZeroPolicy = {
      ...DEFAULT_ZERO_POLICY,
      hideBrokenTraps: false,
      hideDiscontinued: false,
    };
    const revealedZenmux = normalizeCatalogEntry(
      makeRawModel({ providerID: "zenmux", id: "zen-1" }),
      revealedPolicy,
      { providerMeta: zenmuxMeta },
    );
    expect(revealedZenmux.visible).toBe(true);
    expect(revealedZenmux.visibilityReason).toBe("broken_allowed");
  });

  test("enforces Tools Required default and allows opting out", () => {
    const noToolsModel = makeRawModel({
      providerID: "groq",
      id: "llama-3.1-8b-instant",
      supportsTools: false,
    });

    const hidden = normalizeCatalogEntry(noToolsModel, DEFAULT_ZERO_POLICY);
    expect(hidden.visible).toBe(false);
    expect(hidden.visibilityReason).toBe("tools_required");
    expect(hidden.supportsTools).toBe(false);

    const visible = normalizeCatalogEntry(noToolsModel, {
      ...DEFAULT_ZERO_POLICY,
      requireTools: false,
    });
    expect(visible.visible).toBe(true);
    expect(visible.visibilityReason).toBe("free");
  });

  test("supports granular switches for free sandboxes, plan-included, unbilled, and privacy caveats", () => {
    const sandboxMeta = makeProviderMeta({
      id: "google-ai-studio",
      category: "free_sandbox",
      status: "caveated",
      caveats: ["privacy_logging", "regional_restriction"],
    });
    const planMeta = makeProviderMeta({
      id: "github-copilot",
      category: "plan_included",
      status: "active",
      caveats: ["plan_quota"],
    });
    const unbilledMeta = makeProviderMeta({
      id: "local-ollama",
      category: "unbilled",
      status: "active",
    });

    const sandboxModel = makeRawModel({ providerID: "google-ai-studio", id: "gemini-2.5-flash" });
    const planModel = makeRawModel({ providerID: "github-copilot", id: "gpt-4o" });
    const unbilledModel = makeRawModel({ providerID: "local-ollama", id: "qwen3-32b" });

    // Free sandboxes and unbilled are included by default; plan-included is opt-in (false by default)
    expect(
      normalizeCatalogEntry(sandboxModel, DEFAULT_ZERO_POLICY, { providerMeta: sandboxMeta }).visible,
    ).toBe(true);
    const defaultPlan = normalizeCatalogEntry(planModel, DEFAULT_ZERO_POLICY, { providerMeta: planMeta });
    expect(defaultPlan.visible).toBe(false);
    expect(defaultPlan.visibilityReason).toBe("plan_excluded");
    expect(
      normalizeCatalogEntry(unbilledModel, DEFAULT_ZERO_POLICY, { providerMeta: unbilledMeta }).visible,
    ).toBe(true);

    // Excluded or enabled when each switch is flipped
    const noSandboxes = normalizeCatalogEntry(
      sandboxModel,
      { ...DEFAULT_ZERO_POLICY, includeFreeSandboxes: false },
      { providerMeta: sandboxMeta },
    );
    expect(noSandboxes.visible).toBe(false);
    expect(noSandboxes.visibilityReason).toBe("sandbox_excluded");

    const noCaveats = normalizeCatalogEntry(
      sandboxModel,
      { ...DEFAULT_ZERO_POLICY, hidePrivacyCaveats: true },
      { providerMeta: sandboxMeta },
    );
    expect(noCaveats.visible).toBe(false);
    expect(noCaveats.visibilityReason).toBe("privacy_caveat");
    expect(noCaveats.badges).toContain("privacy_logging");

    const optedInPlan = normalizeCatalogEntry(
      planModel,
      { ...DEFAULT_ZERO_POLICY, includePlanIncluded: true },
      { providerMeta: planMeta },
    );
    expect(optedInPlan.visible).toBe(true);
    expect(optedInPlan.visibilityReason).toBe("plan_included");

    const noUnbilled = normalizeCatalogEntry(
      unbilledModel,
      { ...DEFAULT_ZERO_POLICY, includeUnbilled: false },
      { providerMeta: unbilledMeta },
    );
    expect(noUnbilled.visible).toBe(false);
    expect(noUnbilled.visibilityReason).toBe("unbilled_excluded");
  });

  test("github-copilot/gpt-4o resolves via bundled registry to plan_included, hidden by default and visible on opt-in", async () => {
    const registry = await loadBundledRegistry();
    const copilotModel = makeRawModel({
      providerID: "github-copilot",
      id: "gpt-4o",
      cost: [{ input: 0, output: 0 }],
    });

    const hiddenByDefault = normalizeCatalogEntry(copilotModel, DEFAULT_ZERO_POLICY, {
      providers: registry.providers,
      families: registry.families,
    });
    expect(hiddenByDefault.tier).toBe("plan_included");
    expect(hiddenByDefault.providerCategory).toBe("plan_included");
    expect(hiddenByDefault.visible).toBe(false);
    expect(hiddenByDefault.visibilityReason).toBe("plan_excluded");

    const optedIn = normalizeCatalogEntry(
      copilotModel,
      { ...DEFAULT_ZERO_POLICY, includePlanIncluded: true },
      {
        providers: registry.providers,
        families: registry.families,
      },
    );
    expect(optedIn.tier).toBe("plan_included");
    expect(optedIn.providerCategory).toBe("plan_included");
    expect(optedIn.visible).toBe(true);
    expect(optedIn.visibilityReason).toBe("plan_included");

    const copilotAuto = normalizeCatalogEntry(
      makeRawModel({ providerID: "github-copilot", id: "auto", cost: [{ input: 0, output: 0 }] }),
      { ...DEFAULT_ZERO_POLICY, includePlanIncluded: true },
      {
        providers: registry.providers,
        families: registry.families,
      },
    );
    expect(copilotAuto.tier).toBe("paid");
    expect(copilotAuto.providerCategory).toBe("billable_router");
    expect(copilotAuto.visible).toBe(false);
    expect(copilotAuto.visibilityReason).toBe("billable_router_hidden");
  });

  test("fails closed on unpriced models on mixed gateways and never misbadges paid/low_cost models as free_router", async () => {
    const registry = await loadBundledRegistry();
    const opts = { providers: registry.providers, families: registry.families };

    // Unpriced models (both cost: [] and cost: undefined) on mixed gateways MUST fail closed to "paid"
    const unpricedMixed: ReadonlyArray<readonly [string, string]> = [
      ["openrouter", "anthropic/claude-opus-4"],
      ["kilo", "anthropic/claude-sonnet-4"],
      ["vercel", "anthropic/claude-sonnet-4"],
      ["aihubmix", "gpt-4o"],
      ["opencode", "claude-opus-4"],
    ];
    for (const [providerID, id] of unpricedMixed) {
      for (const cost of [[], undefined] as const) {
        const raw: RawModelInput = {
          providerID,
          id,
          supportsTools: true,
          ...(cost !== undefined ? { cost } : {}),
        };
        const entry = normalizeCatalogEntry(raw, DEFAULT_ZERO_POLICY, opts);
        expect(entry.tier).toBe("paid");
        expect(entry.visible).toBe(false);
        expect(entry.providerCategory).not.toBe("free_router");
        expect(entry.badges).not.toContain("free_router");
      }
    }

    // Priced paid & low_cost models on OpenRouter must not carry free_router category or badge
    const paidOr = normalizeCatalogEntry(
      makeRawModel({
        providerID: "openrouter",
        id: "anthropic/claude-sonnet-4",
        cost: [{ input: 3, output: 15 }],
      }),
      DEFAULT_ZERO_POLICY,
      opts,
    );
    expect(paidOr.tier).toBe("paid");
    expect(paidOr.visible).toBe(false);
    expect(paidOr.providerCategory).not.toBe("free_router");
    expect(paidOr.badges).not.toContain("free_router");

    const lowCostOr = normalizeCatalogEntry(
      makeRawModel({
        providerID: "openrouter",
        id: "deepseek/deepseek-v3",
        cost: [{ input: 0.14, output: 0.24 }],
      }),
      { ...DEFAULT_ZERO_POLICY, priceCeiling: "0.25" },
      opts,
    );
    expect(lowCostOr.tier).toBe("low_cost");
    expect(lowCostOr.visible).toBe(true);
    expect(lowCostOr.providerCategory).not.toBe("free_router");
    expect(lowCostOr.badges).not.toContain("free_router");

    // Explicit free routers, :free suffixes, explicit $0 pricing, local runtimes, and dedicated sandboxes stay visible
    for (const [providerID, id] of [
      ["openrouter", "free"],
      ["kilo-auto", "free"],
      ["orcarouter", "free"],
    ] as const) {
      const routerEntry = normalizeCatalogEntry(
        makeRawModel({ providerID, id, cost: [] }),
        DEFAULT_ZERO_POLICY,
        opts,
      );
      expect(routerEntry.tier).toBe("free");
      expect(routerEntry.visible).toBe(true);
      expect(routerEntry.providerCategory).toBe("free_router");
      expect(routerEntry.badges).toContain("free_router");
    }

    const colonFree = normalizeCatalogEntry(
      { providerID: "openrouter", id: "google/gemma-4-31b-it:free", supportsTools: true },
      DEFAULT_ZERO_POLICY,
      opts,
    );
    expect(colonFree.tier).toBe("free");
    expect(colonFree.visible).toBe(true);

    const explicitZeroMixed = normalizeCatalogEntry(
      makeRawModel({ providerID: "aihubmix", id: "deepseek-r1", cost: [{ input: 0, output: 0 }] }),
      DEFAULT_ZERO_POLICY,
      opts,
    );
    expect(explicitZeroMixed.tier).toBe("free");
    expect(explicitZeroMixed.visible).toBe(true);

    const opencodeZero = normalizeCatalogEntry(
      makeRawModel({ providerID: "opencode", id: "big-pickle", cost: [{ input: 0, output: 0 }] }),
      DEFAULT_ZERO_POLICY,
      opts,
    );
    expect(opencodeZero.tier).toBe("unbilled");
    expect(opencodeZero.visible).toBe(true);

    for (const [providerID, id] of [
      ["ollama", "qwen3-32b"],
      ["lmstudio", "gemma-4-31b-it"],
    ] as const) {
      const localEntry = normalizeCatalogEntry(
        { providerID, id, supportsTools: true },
        DEFAULT_ZERO_POLICY,
        opts,
      );
      expect(localEntry.tier).toBe("unbilled");
      expect(localEntry.visible).toBe(true);
    }

    const cerebrasUnpriced = normalizeCatalogEntry(
      { providerID: "cerebras", id: "llama-3.3-70b", supportsTools: true },
      DEFAULT_ZERO_POLICY,
      opts,
    );
    expect(cerebrasUnpriced.tier).toBe("free");
    expect(cerebrasUnpriced.visible).toBe(true);
  });

  test("enforces ultra-cheap price ceilings (off, 0.10, 0.25, 0.50) and pinned/blocked overrides", () => {
    const m008 = makeRawModel({
      providerID: "deepinfra",
      id: "model-008",
      cost: [{ input: 0.04, output: 0.08 }],
    });
    const m020 = makeRawModel({
      providerID: "deepinfra",
      id: "model-020",
      cost: [{ input: 0.1, output: 0.2 }],
    });
    const m045 = makeRawModel({
      providerID: "deepinfra",
      id: "model-045",
      cost: [{ input: 0.25, output: 0.45 }],
    });
    const m120 = makeRawModel({
      providerID: "deepinfra",
      id: "model-120",
      cost: [{ input: 0.6, output: 1.2 }],
    });

    // Ceiling "off" hides all paid/low_cost models
    expect(normalizeCatalogEntry(m008, DEFAULT_ZERO_POLICY).visible).toBe(false);

    // Ceiling "0.10" shows only <= 0.10
    const p010: ZeroPolicy = { ...DEFAULT_ZERO_POLICY, priceCeiling: "0.10" };
    expect(normalizeCatalogEntry(m008, p010).visible).toBe(true);
    expect(normalizeCatalogEntry(m008, p010).visibilityReason).toBe("within_price_ceiling");
    expect(normalizeCatalogEntry(m020, p010).visible).toBe(false);

    // Ceiling "0.25" shows <= 0.25
    const p025: ZeroPolicy = { ...DEFAULT_ZERO_POLICY, priceCeiling: "0.25" };
    expect(normalizeCatalogEntry(m008, p025).visible).toBe(true);
    expect(normalizeCatalogEntry(m020, p025).visible).toBe(true);
    expect(normalizeCatalogEntry(m045, p025).visible).toBe(false);

    // Ceiling "0.50" shows <= 0.50, still hides 1.20
    const p050: ZeroPolicy = { ...DEFAULT_ZERO_POLICY, priceCeiling: "0.50" };
    expect(normalizeCatalogEntry(m045, p050).visible).toBe(true);
    expect(normalizeCatalogEntry(m120, p050).visible).toBe(false);

    // Billable router remains hidden even with 0.50 ceiling
    const billableRouter = normalizeCatalogEntry(
      makeRawModel({ providerID: "openrouter", id: "auto", cost: [{ input: 0.05, output: 0.05 }] }),
      p050,
    );
    expect(billableRouter.visible).toBe(false);
    expect(billableRouter.visibilityReason).toBe("billable_router_hidden");

    // Pinned model overrides hideBillable; blocked provider hides even $0 models
    const pinnedResult = evaluatePolicyVisibility(
      normalizeCatalogEntry(m120, DEFAULT_ZERO_POLICY),
      { ...DEFAULT_ZERO_POLICY, pinnedModels: ["deepinfra/model-120"] },
    );
    expect(pinnedResult).toEqual({ visible: true, reason: "pinned" });

    const blockedResult = evaluatePolicyVisibility(
      normalizeCatalogEntry(makeRawModel({ providerID: "groq", id: "free-1" }), DEFAULT_ZERO_POLICY),
      { ...DEFAULT_ZERO_POLICY, blockedProviders: ["groq"] },
    );
    expect(blockedResult).toEqual({ visible: false, reason: "blocked_provider" });
  });
});

describe("Model.Info.cost array & promotion.factor === 0", () => {
  test("extractModelCost computes max across multi-tier contextOver pricing so paid upper tiers cannot bypass $0", () => {
    const tieredCost = extractModelCost([
      { input: 0, output: 0 },
      { input: 0.15, output: 0.3, contextOver: 128_000 },
    ]);
    expect(tieredCost.hasCostData).toBe(true);
    expect(tieredCost.input).toBe(0);
    expect(tieredCost.output).toBe(0);
    expect(tieredCost.maxInput).toBe(0.15);
    expect(tieredCost.maxOutput).toBe(0.3);
    expect(tieredCost.effective).toBe(0.3);
    expect(tieredCost.isZeroCost).toBe(false);
    expect(tieredCost.hasTieredContextPricing).toBe(true);

    const model = makeRawModel({
      providerID: "tiered-provider",
      id: "tiered-model",
      cost: [
        { input: 0, output: 0 },
        { input: 0.15, output: 0.3, tier: { type: "context", size: 128_000 } },
      ],
    });
    expect(classifyTier(model)).toBe("low_cost");
    const entry = normalizeCatalogEntry(model, DEFAULT_ZERO_POLICY);
    expect(entry.visible).toBe(false);
    expect(entry.effectiveCostPerMillion).toBe(0.3);
    expect(entry.badges).toContain("tiered_context_cost");

    // Hidden under 0.25 ceiling, visible under 0.50 ceiling
    expect(
      normalizeCatalogEntry(model, { ...DEFAULT_ZERO_POLICY, priceCeiling: "0.25" }).visible,
    ).toBe(false);
    expect(
      normalizeCatalogEntry(model, { ...DEFAULT_ZERO_POLICY, priceCeiling: "0.50" }).visible,
    ).toBe(true);
  });

  test("extractModelCost treats non-zero cache cost as non-zero", () => {
    const cachePriced = extractModelCost([
      { input: 0, output: 0, cache: { read: 0.02, write: 0.05 } },
    ]);
    expect(cachePriced.isZeroCost).toBe(false);
  });

  test("handles experimental.promotion.factor === 0 as promo_free with includeFreePromos switch", () => {
    const promoModel = makeRawModel({
      providerID: "opencode",
      id: "promo-coder",
      cost: [{ input: 3.0, output: 15.0 }],
      experimental: { promotion: { factor: 0, until: "2026-12-31" } },
    });
    expect(isFreePromotion(promoModel)).toBe(true);
    expect(classifyTier(promoModel)).toBe("promo_free");

    const included = normalizeCatalogEntry(promoModel, DEFAULT_ZERO_POLICY);
    expect(included.visible).toBe(true);
    expect(included.visibilityReason).toBe("free_promotion");
    expect(included.effectiveCostPerMillion).toBe(0);
    expect(included.badges).toContain("promo_free");
    expect(included.caveats).toContain("promo_until:2026-12-31");

    const excluded = normalizeCatalogEntry(promoModel, {
      ...DEFAULT_ZERO_POLICY,
      includeFreePromos: false,
    });
    expect(excluded.visible).toBe(false);
    expect(excluded.visibilityReason).toBe("promo_excluded");
  });

  test("toRawModelInput converts OpenCode Model.Info cost array and promotion metadata accurately", () => {
    const modelInfo = {
      id: "gemini-2.5-pro",
      providerID: "google",
      name: "Gemini 2.5 Pro",
      family: "gemini-2.5",
      status: "active",
      cost: [
        { input: 0, output: 0 },
        { input: 1.25, output: 2.5, tier: { type: "context", size: 200_000 } },
      ],
      limit: { context: 1_000_000, output: 65_536 },
      capabilities: { tools: true, input: ["text", "image"] },
      experimental: { promotion: { factor: 0, until: "2026-09-01" } },
      variants: [{ id: "thinking" }],
      time: { released: Date.UTC(2026, 2, 15) },
    } as unknown as Model.Info;

    const raw = toRawModelInput(modelInfo);
    expect(raw.id).toBe("gemini-2.5-pro");
    expect(raw.providerID).toBe("google");
    expect(raw.cost?.length).toBe(2);
    expect(raw.experimental?.promotion?.factor).toBe(0);
    expect(raw.supportsTools).toBe(true);
    expect(raw.supportsVision).toBe(true);
    expect(raw.supportsReasoning).toBe(true);
    expect(raw.releaseDate).toBe("2026-03-15");
    expect(raw.variants).toEqual(["thinking"]);
  });
});

describe("PolicyStore: ctx.options seeding & ctx.storage persistence", () => {
  test("seeds policy and defaultModel from ctx.options (flat and nested) and persists overrides via ctx.storage", async () => {
    const storage = createMemoryStorage();
    const store = new PolicyStore(storage, {
      priceCeiling: "0.10",
      offlineMode: true,
      policy: { hidePrivacyCaveats: true, requireTools: false },
      defaultModel: { providerID: "openrouter", modelID: "free" },
    });

    const hydrated = await store.hydrate();
    expect(hydrated.policy.priceCeiling).toBe("0.10");
    expect(hydrated.policy.offlineMode).toBe(true);
    expect(hydrated.policy.hidePrivacyCaveats).toBe(true);
    expect(hydrated.policy.requireTools).toBe(false);
    expect(hydrated.defaultModel).toEqual({ providerID: "openrouter", modelID: "free" });

    // Mutate and persist via setPolicy / setDefaultModel
    await store.setPolicy({ priceCeiling: "0.25", groupBy: "provider" });
    await store.setDefaultModel({ providerID: "groq", modelID: "llama-3.3-70b", variant: "fast" });
    expect(storage.data.has(KEY_POLICY)).toBe(true);
    expect(storage.data.has(KEY_DEFAULT_MODEL)).toBe(true);

    // Re-hydrating a fresh PolicyStore against the same storage restores persisted state over ctx.options
    const reloaded = new PolicyStore(storage, { priceCeiling: "off", offlineMode: false });
    const rehydrated = await reloaded.hydrate();
    expect(rehydrated.policy.priceCeiling).toBe("0.25");
    expect(rehydrated.policy.groupBy).toBe("provider");
    expect(rehydrated.defaultModel).toEqual({
      providerID: "groq",
      modelID: "llama-3.3-70b",
      variant: "fast",
    });

    await reloaded.clearDefaultModel();
    expect(reloaded.getDefaultModel()).toBeUndefined();
    expect(storage.data.has(KEY_DEFAULT_MODEL)).toBe(false);
  });

  test("parsePluginOptions gracefully ignores malformed non-object inputs", () => {
    expect(parsePluginOptions(null)).toEqual({});
    expect(parsePluginOptions("invalid")).toEqual({});
    expect(parsePluginOptions([1, 2, 3])).toEqual({});
  });

  test("parseCooldownEntry rejects entries with non-finite startedAt even when other numeric fields are finite", () => {
    expect(
      parseCooldownEntry({
        key: "openrouter/free",
        providerID: "openrouter",
        modelID: "free",
        reason: "http_429",
        startedAt: Number.NaN,
        expiresAt: 5_000,
        hitCount: 1,
      }),
    ).toBeUndefined();
  });
});

describe("Server plugin transform: editor.default.set & ctx.model.reload()", () => {
  test("sync model transform hides paid models, sets default via modelID, and reacts to reload()", async () => {
    const storage = createMemoryStorage();
    const models = [
      {
        id: "openrouter/free",
        providerID: "openrouter",
        name: "OpenRouter Free",
        status: "active",
        cost: [{ input: 0, output: 0 }],
        limit: { context: 128_000, output: 8_192 },
        capabilities: { tools: true, input: ["text"] },
      },
      {
        id: "paid-flagship",
        providerID: "anthropic",
        name: "Paid Flagship",
        status: "active",
        cost: [{ input: 3.0, output: 15.0 }],
        limit: { context: 200_000, output: 8_192 },
        capabilities: { tools: true, input: ["text"] },
      },
    ];

    const enabledByKey = new Map<string, boolean>();
    const defaultSetCalls: Array<{ readonly providerID: string; readonly modelID: string }> = [];
    let transformCallback: ((editor: unknown) => void) | undefined;
    let reloadCount = 0;

    function runTransform(): void {
      if (transformCallback === undefined) return;
      const editor = {
        list: () => models,
        update: (providerID: string, modelID: string, mutator: (draft: { enabled: boolean }) => void) => {
          const draft = { enabled: true };
          mutator(draft);
          enabledByKey.set(`${providerID}/${modelID}`, draft.enabled);
        },
        default: {
          set: (providerID: string, modelID: string) => {
            defaultSetCalls.push({ providerID, modelID });
          },
        },
      };
      transformCallback(editor);
    }

    const fakeCtx = {
      storage,
      options: {
        offlineMode: true,
        autoSyncOnBoot: false,
        defaultModel: { providerID: "openrouter", modelID: "openrouter/free" },
      },
      model: {
        transform: async (cb: (editor: unknown) => void) => {
          transformCallback = cb;
          return { dispose: async () => undefined };
        },
        reload: async () => {
          reloadCount += 1;
          runTransform();
        },
      },
      rpc: {
        register: async () => ({
          events: { emit: async () => undefined },
          dispose: async () => undefined,
        }),
      },
      session: {
        hook: async () => ({ dispose: async () => undefined }),
        switchModel: async () => undefined,
      },
    } as unknown as Plugin.Context;

    const dispose = await serverPlugin.setup(fakeCtx);
    try {
      expect(reloadCount).toBe(1);
      expect(enabledByKey.get("openrouter/openrouter/free")).toBe(true);
      expect(enabledByKey.get("anthropic/paid-flagship")).toBe(false);
      expect(defaultSetCalls).toEqual([
        { providerID: "openrouter", modelID: "openrouter/free" },
      ]);
    } finally {
      if (typeof dispose === "function") {
        await dispose();
      }
    }
  });

  test("serverPlugin.setup treats models with omitted capabilities.tools as tool-capable under requireTools: true", async () => {
    const storage = createMemoryStorage();
    const models = [
      {
        id: "openrouter/free",
        providerID: "openrouter",
        name: "OpenRouter Free (No Capabilities)",
        status: "active",
        cost: [{ input: 0, output: 0 }],
        limit: { context: 128_000, output: 8_192 },
      },
      {
        id: "groq/no-tools-field",
        providerID: "groq",
        name: "Groq Model (Empty Capabilities)",
        status: "active",
        cost: [{ input: 0, output: 0 }],
        limit: { context: 128_000, output: 8_192 },
        capabilities: {},
      },
    ];

    const enabledByKey = new Map<string, boolean>();
    let transformCallback: ((editor: unknown) => void) | undefined;

    const fakeCtx = {
      storage,
      options: {
        offlineMode: true,
        autoSyncOnBoot: false,
        requireTools: true,
      },
      model: {
        transform: async (cb: (editor: unknown) => void) => {
          transformCallback = cb;
          return { dispose: async () => undefined };
        },
        reload: async () => {
          if (transformCallback === undefined) return;
          transformCallback({
            list: () => models,
            update: (providerID: string, modelID: string, mutator: (draft: { enabled: boolean }) => void) => {
              const draft = { enabled: false };
              mutator(draft);
              enabledByKey.set(`${providerID}/${modelID}`, draft.enabled);
            },
            default: {
              set: () => undefined,
            },
          });
        },
      },
      rpc: {
        register: async () => ({
          events: { emit: async () => undefined },
          dispose: async () => undefined,
        }),
      },
      session: {
        hook: async () => ({ dispose: async () => undefined }),
        switchModel: async () => undefined,
      },
    } as unknown as Plugin.Context;

    const dispose = await serverPlugin.setup(fakeCtx);
    try {
      expect(enabledByKey.get("openrouter/openrouter/free")).toBe(true);
      expect(enabledByKey.get("groq/groq/no-tools-field")).toBe(true);
    } finally {
      if (typeof dispose === "function") {
        await dispose();
      }
    }
  });
});
