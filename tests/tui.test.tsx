/** @jsxImportSource @opentui/solid */
import { describe, expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import type { JSX } from "@opentui/solid";
import type { Plugin } from "@opencode/plugin/tui";
import {
  cycleOption,
  formatContextLimit,
  formatModelPickerOption,
  formatStatusPill,
  formatTierLabel,
  resolveActiveSessionId,
  ZERO_PANEL_NAME,
  ZERO_ROUTE_NAME,
  ZERO_SETUP_ROUTE_NAME,
} from "../src/tui/controller.ts";
import tuiPlugin from "../src/tui/index.tsx";
import { formatEntryRow, formatGroupHeader } from "../src/tui/views/ExplorerView.tsx";
import { summarizeProviders } from "../src/tui/views/SetupWizardView.tsx";
import {
  DEFAULT_ZERO_POLICY,
  type CatalogEntry,
  type CooldownEntry,
  type FailoverEvent,
  type ProviderMeta,
  type ZeroState,
} from "../src/shared/types.ts";

const SAMPLE_ENTRIES: readonly CatalogEntry[] = [
  {
    key: "openrouter/google/gemma-4-31b-it:free",
    providerID: "openrouter",
    modelID: "google/gemma-4-31b-it:free",
    name: "Gemma 4 31B IT",
    familyID: "gemma-4-31b-it",
    tier: "free",
    isFreePromotion: false,
    inputCostPerMillion: 0,
    outputCostPerMillion: 0,
    effectiveCostPerMillion: 0,
    contextLimit: 131_072,
    outputLimit: 8_192,
    releaseDate: "2026-03-01",
    capabilities: ["chat", "code", "tool_use", "vision"],
    supportsTools: true,
    providerCategory: "free_router",
    badges: ["$0"],
    variants: ["default"],
    visible: true,
    visibilityReason: "zero_tier",
    inCooldown: false,
    caveats: ["rate_limited"],
  },
  {
    key: "google-ai-studio/gemma-4-31b-it",
    providerID: "google-ai-studio",
    modelID: "gemma-4-31b-it",
    name: "Gemma 4 31B (AI Studio)",
    familyID: "gemma-4-31b-it",
    tier: "free",
    isFreePromotion: false,
    inputCostPerMillion: 0,
    outputCostPerMillion: 0,
    effectiveCostPerMillion: 0,
    contextLimit: 1_000_000,
    outputLimit: 8_192,
    releaseDate: "2026-03-01",
    capabilities: ["chat", "tool_use", "reasoning"],
    supportsTools: true,
    providerCategory: "free_sandbox",
    badges: ["free_sandbox"],
    variants: [],
    visible: true,
    visibilityReason: "zero_tier",
    inCooldown: true,
    cooldownUntil: 90_000,
    caveats: ["privacy_logging", "rate_limited"],
  },
  {
    key: "openrouter/deepseek/deepseek-v3",
    providerID: "openrouter",
    modelID: "deepseek/deepseek-v3",
    name: "DeepSeek V3",
    familyID: "deepseek-v3",
    tier: "low_cost",
    isFreePromotion: false,
    inputCostPerMillion: 0.14,
    outputCostPerMillion: 0.24,
    effectiveCostPerMillion: 0.24,
    contextLimit: 65_536,
    outputLimit: 8_192,
    capabilities: ["chat", "code", "tool_use"],
    supportsTools: true,
    providerCategory: "free_router",
    variants: [],
    visible: false,
    visibilityReason: "billable_hidden",
    inCooldown: false,
    caveats: [],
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
    aliases: ["or"],
    quotaSummary: "50 req/day free",
    caveats: ["rate_limited"],
    notes: "Free :free routes",
  },
  {
    id: "zenmux",
    name: "ZenMux",
    category: "broken_trap",
    status: "broken",
    zeroEligible: false,
    billableRisk: true,
    aliases: [],
    caveats: ["web_only"],
    notes: "Web-only trap",
  },
];

const SAMPLE_COOLDOWN: CooldownEntry = {
  key: "google-ai-studio/gemma-4-31b-it",
  providerID: "google-ai-studio",
  modelID: "gemma-4-31b-it",
  reason: "http_429",
  statusCode: 429,
  startedAt: 1_000,
  expiresAt: 61_000,
  hitCount: 2,
};

const SAMPLE_FAILOVER: FailoverEvent = {
  id: "fo-1",
  timestamp: 2_000,
  sessionID: "sess-1",
  fromProviderID: "google-ai-studio",
  fromModelID: "gemma-4-31b-it",
  toProviderID: "openrouter",
  toModelID: "google/gemma-4-31b-it:free",
  reason: "http_429",
  statusCode: 429,
  familyID: "gemma-4-31b-it",
  action: "switch_model",
};

function makeState(overrides: Partial<ZeroState> = {}): ZeroState {
  return {
    policy: DEFAULT_ZERO_POLICY,
    defaultModel: { providerID: "openrouter", modelID: "google/gemma-4-31b-it:free" },
    registryVersion: "1.2.0",
    registrySource: "embedded",
    registryUpdatedAt: "2026-04-01T00:00:00Z",
    totalModels: 3,
    visibleModels: 2,
    activeCooldowns: [],
    recentFailovers: [],
    ...overrides,
  };
}

interface MockCommand {
  readonly id?: string;
  readonly title?: string;
  readonly bind?: false | string;
  readonly slash?: { readonly name: string; readonly arguments?: true };
  readonly run: (input?: string) => void | false | Promise<void>;
}

interface MockKeymapLayer {
  readonly mode?: string;
  readonly priority?: number;
  readonly commands?: readonly MockCommand[];
}

interface MockSelectOption<Value> {
  readonly title: string;
  readonly value: Value;
  readonly description?: string;
  readonly footer?: string;
  readonly category?: string;
}

interface MockSelectRequest<Value> {
  readonly title: string;
  readonly placeholder?: string;
  readonly options: readonly MockSelectOption<Value>[];
  readonly current?: Value;
  readonly search?: (query: string, options: readonly MockSelectOption<Value>[]) => readonly MockSelectOption<Value>[];
  readonly actions?: ReadonlyArray<{
    readonly bind: string;
    readonly title: string;
    readonly selection?: "required" | "none";
    readonly onTrigger: (value?: Value) => void;
  }>;
}

function createTuiHarness(options?: {
  readonly initialState?: ZeroState;
  readonly entries?: readonly CatalogEntry[];
  readonly providers?: readonly ProviderMeta[];
  readonly panelOpenResult?: boolean;
  readonly activeSessionID?: string;
  readonly disableDialogSelect?: boolean;
  readonly disableKeymapDispatch?: boolean;
  readonly failRpc?: boolean;
  readonly failSwitch?: boolean;
  readonly failCreate?: boolean;
}) {
  let state = options?.initialState ?? makeState();
  const entries = options?.entries ?? SAMPLE_ENTRIES;
  const providers = options?.providers ?? SAMPLE_PROVIDERS;
  const slots = new Map<string, (input: Record<string, unknown>) => JSX.Element>();
  const routes = new Map<string, (input?: { readonly data?: Record<string, unknown> }) => JSX.Element>();
  const rpcListeners = new Map<string, (event: { readonly data: unknown }) => void>();
  const dataListeners = new Map<string, (event: unknown) => void>();
  const toasts: Array<{ readonly title?: string; readonly message: string; readonly variant?: string }> = [];
  const navigations: Array<Record<string, unknown>> = [];
  const switchedModels: Array<{ readonly sessionID: string; readonly model: Record<string, unknown> }> = [];
  const createdSessions: Array<Record<string, unknown>> = [];
  const policyPatches: Array<Record<string, unknown>> = [];
  const clearedCooldownInputs: Array<Record<string, unknown>> = [];
  const shownDialogs: Array<() => JSX.Element> = [];
  const selectRequests: Array<MockSelectRequest<unknown>> = [];
  const selectReturnQueue: unknown[] = [];
  let dialogClearedCount = 0;
  let getStateCalls = 0;
  let listCatalogCalls = 0;
  let syncCalls = 0;
  let commands: readonly MockCommand[] = [];
  const keymapLayers: MockKeymapLayer[] = [];
  const dispatchedCommands: string[] = [];
  const currentRoute: Record<string, unknown> =
    options?.activeSessionID !== undefined ? { type: "session", sessionID: options.activeSessionID } : { type: "home" };

  const rpcClient = {
    getState: async () => {
      getStateCalls += 1;
      if (options?.failRpc) throw new Error("rpc_down");
      return state;
    },
    setPolicy: async (patch: Record<string, unknown>) => {
      if (options?.failRpc) throw new Error("policy_failed");
      policyPatches.push(patch);
      state = { ...state, policy: { ...state.policy, ...patch } };
      return state;
    },
    setDefaultModel: async (input: { readonly providerID: string; readonly modelID: string; readonly variant?: string }) => {
      if (options?.failRpc) throw new Error("default_failed");
      state = { ...state, defaultModel: { providerID: input.providerID, modelID: input.modelID, ...(input.variant !== undefined ? { variant: input.variant } : {}) } };
      return { providerID: input.providerID, modelID: input.modelID, ...(input.variant !== undefined ? { variant: input.variant } : {}), appliedToSession: true };
    },
    listCatalog: async () => {
      listCatalogCalls += 1;
      if (options?.failRpc) throw new Error("catalog_failed");
      return {
        totalModels: entries.length,
        visibleModels: entries.filter((e) => e.visible).length,
        groupBy: "flat",
        sortBy: "context_desc",
        groups: entries.length > 0 ? [{ id: "all", label: "All Models", axis: "flat", poolSize: entries.length, bestContextLimit: 1_000_000, lowestEffectiveCost: 0, entries }] : [],
      };
    },
    listProviders: async () => {
      if (options?.failRpc) throw new Error("providers_failed");
      return { schemaVersion: state.registryVersion, updatedAt: state.registryUpdatedAt, providers };
    },
    clearCooldown: async (input: Record<string, unknown>) => {
      if (options?.failRpc) throw new Error("clear_failed");
      clearedCooldownInputs.push(input);
      const count = state.activeCooldowns.length;
      state = { ...state, activeCooldowns: [] };
      return { clearedCount: count, remainingCooldowns: [] };
    },
    syncRegistry: async () => {
      syncCalls += 1;
      if (options?.failRpc) throw new Error("sync_failed");
      return { updated: true, schemaVersion: "1.3.0", updatedAt: "2026-04-02T00:00:00Z", source: "remote" as const, providerCount: providers.length, familyCount: 53 };
    },
    events: {
      on: (name: string, cb: (event: { readonly data: unknown }) => void) => {
        rpcListeners.set(name, cb);
        return () => { rpcListeners.delete(name); };
      },
    },
  };

  const ctx = {
    client: {
      rpc: () => rpcClient,
      session: {
        switchModel: async (input: { readonly sessionID: string; readonly model: Record<string, unknown> }) => {
          if (options?.failSwitch) throw new Error("switch_failed");
          switchedModels.push(input);
        },
        create: async (input: Record<string, unknown>) => {
          if (options?.failCreate) throw new Error("create_failed");
          createdSessions.push(input);
          return { id: "sess-new-42" };
        },
      },
    },
    data: {
      on: (type: string, handler: (event: unknown) => void) => {
        dataListeners.set(type, handler);
        return () => { dataListeners.delete(type); };
      },
    },
    keymap: {
      layer: (factory: () => MockKeymapLayer) => {
        const layer = factory();
        keymapLayers.push(layer);
        if (layer.commands !== undefined) {
          commands = [...commands, ...layer.commands];
        }
      },
      ...(options?.disableKeymapDispatch
        ? {}
        : {
            dispatch: (id: string) => {
              dispatchedCommands.push(id);
            },
          }),
    },
    ui: {
      dialog: {
        show: (render: () => JSX.Element) => { shownDialogs.push(render); },
        clear: () => { dialogClearedCount += 1; },
        ...(options?.disableDialogSelect ? {} : {
          select: async <Value,>(req: MockSelectRequest<Value>): Promise<Value | undefined> => {
            selectRequests.push(req as MockSelectRequest<unknown>);
            return selectReturnQueue.shift() as Value | undefined;
          },
        }),
      },
      toast: { show: (toast: { readonly title?: string; readonly message: string; readonly variant?: string }) => { toasts.push(toast); } },
      panel: { open: () => options?.panelOpenResult ?? true, close: () => undefined, current: () => undefined },
      tabs: { list: () => [] },
      router: {
        register: (page: { readonly name: string; readonly render: (input?: { readonly data?: Record<string, unknown> }) => JSX.Element }) => {
          routes.set(page.name, page.render);
          return () => { routes.delete(page.name); };
        },
        navigate: (dest: Record<string, unknown>) => {
          navigations.push({ ...dest });
          // Mutate currentRoute in-place (mirrors OpenCode v2.5.1 Solid Store proxy behavior)
          for (const key of Object.keys(currentRoute)) {
            delete currentRoute[key];
          }
          Object.assign(currentRoute, dest);
        },
        current: () => currentRoute,
      },
      slot: (claim: { readonly append?: string; readonly render: (input: Record<string, unknown>) => JSX.Element }) => {
        if (claim.append !== undefined) slots.set(claim.append, claim.render);
        return () => { if (claim.append !== undefined) slots.delete(claim.append); };
      },
    },
  } as unknown as Plugin.Context;

  const findCommand = (id: string): MockCommand => {
    const found = commands.find((cmd) => cmd.id === id);
    if (found === undefined) throw new Error(`Command not found: ${id}`);
    return found;
  };

  return {
    ctx, slots, routes, rpcListeners, dataListeners, toasts, navigations,
    switchedModels, createdSessions, policyPatches, clearedCooldownInputs,
    shownDialogs, findCommand,
    dispatchedCommands,
    getKeymapLayers: () => keymapLayers,
    getSelectRequests: () => selectRequests,
    pushSelectResult: (value: unknown) => { selectReturnQueue.push(value); },
    getDialogClearedCount: () => dialogClearedCount,
    getStats: () => ({ getStateCalls, listCatalogCalls, syncCalls }),
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

async function renderToText(renderFn: () => JSX.Element, width = 100, height = 24): Promise<string> {
  const rendered = await testRender(renderFn, { width, height });
  try {
    await rendered.renderOnce();
    return rendered.captureCharFrame();
  } finally {
    rendered.renderer.destroy();
  }
}

describe("TUI formatting, option builders, and session resolution", () => {
  test("formats context limits, tiers, status pills, picker options, rows, and provider summaries", () => {
    expect(formatContextLimit(1_000_000)).toBe("1M");
    expect(formatContextLimit(1_500_000)).toBe("1.5M");
    expect(formatContextLimit(131_072)).toBe("131K");
    expect(formatContextLimit(512)).toBe("512");

    expect(formatTierLabel("free", false)).toBe("$0");
    expect(formatTierLabel("free", true)).toBe("PROMO $0");
    expect(formatTierLabel("promo_free", false)).toBe("PROMO $0");
    expect(formatTierLabel("plan_included", false)).toBe("PLAN");
    expect(formatTierLabel("unbilled", false)).toBe("UNBILLED");
    expect(formatTierLabel("low_cost", false)).toBe("LOW");
    expect(formatTierLabel("paid", false)).toBe("PAID");
    expect(formatTierLabel("broken", false)).toBe("BROKEN");

    expect(formatStatusPill(makeState(), false)).toBe("[Zero $0 · 2/3]");
    expect(formatStatusPill(makeState({ policy: { ...DEFAULT_ZERO_POLICY, enabled: false } }), false)).toBe("[Zero OFF · 2/3]");
    expect(formatStatusPill(makeState({ policy: { ...DEFAULT_ZERO_POLICY, priceCeiling: "0.10" } }), false)).toBe("[Zero ≤$0.10 · 2/3]");
    expect(formatStatusPill(makeState({ activeCooldowns: [SAMPLE_COOLDOWN] }), false)).toBe("[Zero $0 · 2/3 · 1 cd]");
    expect(formatStatusPill(makeState({ policy: { ...DEFAULT_ZERO_POLICY, offlineMode: true } }), false)).toBe("[Zero $0 · 2/3 · offline]");
    expect(formatStatusPill(makeState({ policy: { ...DEFAULT_ZERO_POLICY, offlineMode: true } }), true)).toBe("[Zero $0 · 2/3 · syncing]");

    const optDefault = formatModelPickerOption(SAMPLE_ENTRIES[0]!, true);
    expect(optDefault.title).toBe("Gemma 4 31B IT ★");
    expect(optDefault.category).toBe("gemma-4-31b-it · $0");
    expect(optDefault.description).toContain("openrouter/google/gemma-4-31b-it:free");
    expect(optDefault.description).toContain("131K ctx · $0");
    expect(optDefault.description).toContain("caveats: rate_limited");
    expect(optDefault.footer).toBe("$0 · 131K ctx · 1 caveat");

    const optCooldown = formatModelPickerOption(SAMPLE_ENTRIES[1]!, false);
    expect(optCooldown.title).toBe("Gemma 4 31B (AI Studio)");
    expect(optCooldown.description).toContain("[cooldown]");
    expect(optCooldown.footer).toBe("$0 · 1M ctx · COOLDOWN · 2 caveats");

    const optLowCost = formatModelPickerOption(SAMPLE_ENTRIES[2]!, false);
    expect(optLowCost.description).toContain("$0.24/M");
    expect(optLowCost.footer).toBe("LOW · 66K ctx");

    expect(formatEntryRow(SAMPLE_ENTRIES[0]!, true)).toContain("★ · $0 · 131K · $0 [rate_limited]");
    expect(formatEntryRow(SAMPLE_ENTRIES[1]!, false)).toContain("[COOLDOWN] [privacy_logging,rate_limited]");
    expect(formatEntryRow(SAMPLE_ENTRIES[2]!, false)).toBe(
      "  • openrouter/deepseek/deepseek-v3 · LOW · 66K · $0.24/M",
    );
    expect(
      formatGroupHeader({ id: "gemma-4-31b-it", label: "Gemma 4 31B", axis: "family", poolSize: 1, bestContextLimit: 131_072, lowestEffectiveCost: 0, entries: [SAMPLE_ENTRIES[0]!] }),
    ).toBe("Gemma 4 31B (1 route · best 131K · min $0)");
    expect(
      formatGroupHeader({ id: "deepseek", label: "DeepSeek", axis: "family", poolSize: 2, bestContextLimit: 65_536, lowestEffectiveCost: 0.24, entries: [] }),
    ).toBe("DeepSeek (2 routes · best 66K · min $0.24/M)");

    const summary = summarizeProviders([
      ...SAMPLE_PROVIDERS,
      {
        id: "mixed-router",
        name: "Mixed Router",
        category: "billable_router",
        status: "billable",
        zeroEligible: true,
        billableRisk: true,
        aliases: [],
        caveats: ["billable_routing"],
        notes: "Mixed zero+billable",
      },
    ]);
    expect(summary.zeroEligible.map((p) => p.id)).toEqual(["openrouter"]);
    expect(summary.billableOrTraps.map((p) => p.id)).toEqual(["zenmux", "mixed-router"]);

    expect(cycleOption(["a", "b", "c"], "a")).toBe("b");
    expect(cycleOption(["a", "b", "c"], "c")).toBe("a");
    expect(cycleOption(["a", "b", "c"], "missing")).toBe("a");
  });

  test("resolves active session ID across explicit, panel, router, and tabs sources", () => {
    const mockCtx = (overrides: { panelSession?: string; route?: Record<string, unknown>; tabs?: ReadonlyArray<{ readonly sessionID: string; readonly active: boolean }> }) =>
      ({
        ui: {
          panel: { current: () => (overrides.panelSession !== undefined ? { name: "zero", sessionID: overrides.panelSession } : undefined) },
          router: { current: () => overrides.route ?? { type: "home" } },
          tabs: { list: () => overrides.tabs ?? [] },
        },
      }) as unknown as Plugin.Context;

    expect(resolveActiveSessionId(mockCtx({}), "explicit-1")).toBe("explicit-1");
    expect(resolveActiveSessionId(mockCtx({ panelSession: "panel-1" }))).toBe("panel-1");
    expect(resolveActiveSessionId(mockCtx({ route: { type: "session", sessionID: "route-1" } }))).toBe("route-1");
    expect(resolveActiveSessionId(mockCtx({ tabs: [{ sessionID: "tab-bg", active: false }, { sessionID: "tab-active", active: true }] }))).toBe("tab-active");
    expect(resolveActiveSessionId(mockCtx({}))).toBeUndefined();
  });
});

describe("TUI Quick Model Picker (/zero) and Model Switching", () => {
  test("opens dialog.select with family/tier/context/caveats, search filter, and all 5 actions", async () => {
    const harness = createTuiHarness({ activeSessionID: "sess-1" });
    const cleanup = await tuiPlugin.setup(harness.ctx);
    await flushMicrotasks();

    expect(harness.getKeymapLayers()[0]?.mode).toBe("global");

    const pickerCmd = harness.findCommand("zero.picker");
    expect(pickerCmd.slash?.name).toBe("zero");
    expect(pickerCmd.slash?.arguments).toBe(true);
    expect(pickerCmd.bind).toBe("alt+z");

    harness.pushSelectResult(SAMPLE_ENTRIES[0]);
    await pickerCmd.run();

    const req = harness.getSelectRequests()[0] as MockSelectRequest<CatalogEntry> | undefined;
    expect(req).toBeDefined();
    expect(req?.options.length).toBe(2);
    expect(req?.current?.key).toBe(SAMPLE_ENTRIES[0]!.key);
    expect(req?.search?.("", req.options).length).toBe(2);
    expect(req?.search?.("privacy_logging", req.options).length).toBe(1);
    expect(req?.search?.("nonexistent-xyz", req.options).length).toBe(0);

    expect(harness.switchedModels).toEqual([
      { sessionID: "sess-1", model: { id: "google/gemma-4-31b-it:free", providerID: "openrouter", variant: "default" } },
    ]);

    const actionMap = new Map(req?.actions?.map((a) => [a.bind, a]));
    expect([...actionMap.keys()].every((bind) => bind.length > 1)).toBe(true);
    expect(actionMap.get("ctrl+s")?.title).toBe("Switch Current Session");
    expect(actionMap.get("ctrl+d")?.title).toBe("Set Default for New Chats");
    expect(actionMap.get("ctrl+n")?.title).toBe("Start New Chat with Model");
    expect(actionMap.get("ctrl+e")?.title).toBe("Open Explorer Matrix");
    expect(actionMap.get("ctrl+w")?.title).toBe("Setup Wizard");

    actionMap.get("ctrl+s")?.onTrigger(SAMPLE_ENTRIES[1]);
    actionMap.get("ctrl+d")?.onTrigger(SAMPLE_ENTRIES[1]);
    actionMap.get("ctrl+n")?.onTrigger(SAMPLE_ENTRIES[0]);
    actionMap.get("ctrl+e")?.onTrigger();
    actionMap.get("ctrl+w")?.onTrigger();
    await flushMicrotasks();

    expect(harness.switchedModels.length).toBe(2);
    expect(harness.switchedModels[1]?.model).toEqual({ id: "gemma-4-31b-it", providerID: "google-ai-studio" });
    expect(harness.createdSessions).toEqual([{ model: { id: "google/gemma-4-31b-it:free", providerID: "openrouter", variant: "default" } }]);
    expect(harness.navigations).toContainEqual({ type: "session", sessionID: "sess-new-42" });
    expect(harness.navigations).toContainEqual({ type: "plugin", name: ZERO_SETUP_ROUTE_NAME });
    expect(harness.getDialogClearedCount()).toBe(4);

    if (typeof cleanup === "function") await cleanup();
  });

  test("falls back to dialog.show when catalog is empty or dialog.select is unavailable, and warns when no active session", async () => {
    const emptyHarness = createTuiHarness({ entries: [], disableDialogSelect: true });
    const cleanupEmpty = await tuiPlugin.setup(emptyHarness.ctx);
    await flushMicrotasks();

    await emptyHarness.findCommand("zero.picker").run("gemma");
    expect(emptyHarness.shownDialogs.length).toBe(1);
    const dialogFrame = await renderToText(() => emptyHarness.shownDialogs[0]!());
    expect(dialogFrame).toContain("No models match current Explorer filters.");
    expect(dialogFrame).toContain("Search: gemma");
    if (typeof cleanupEmpty === "function") await cleanupEmpty();

    const noSessionHarness = createTuiHarness();
    const cleanupNoSession = await tuiPlugin.setup(noSessionHarness.ctx);
    await flushMicrotasks();
    noSessionHarness.pushSelectResult(SAMPLE_ENTRIES[0]);
    await noSessionHarness.findCommand("zero.picker").run();
    expect(noSessionHarness.switchedModels.length).toBe(0);
    expect(noSessionHarness.toasts.some((t) => t.variant === "warning" && t.message.includes("No active session"))).toBe(true);
    if (typeof cleanupNoSession === "function") await cleanupNoSession();
  });
});

describe("TUI Explorer Matrix, Setup Wizard, Policy Controls & Reactive Sync", () => {
  test("renders Explorer Matrix panel & Setup Wizard route and exercises grouping, sorting, facets, cooldown clear, and policy flags", async () => {
    const harness = createTuiHarness({
      initialState: makeState({ activeCooldowns: [SAMPLE_COOLDOWN], recentFailovers: [SAMPLE_FAILOVER] }),
      panelOpenResult: false,
    });
    const cleanup = await tuiPlugin.setup(harness.ctx);
    await flushMicrotasks();

    harness.findCommand("zero.open").run();
    expect(harness.navigations).toContainEqual({ type: "plugin", name: ZERO_ROUTE_NAME });

    const panelRender = harness.slots.get("session.panel");
    expect(panelRender?.({ name: "other", sessionID: "sess-1" })).toBeNull();
    const explorerFrame = await renderToText(() => panelRender!({ name: ZERO_PANEL_NAME, sessionID: "sess-1" }), 110, 26);
    expect(explorerFrame).toContain("OpenCode Zero ($0 Workspace)");
    expect(explorerFrame).toContain("Ceiling: $0 only");
    expect(explorerFrame).toContain("Matrix: Group=family · Sort=context_desc · Facets=none");
    expect(explorerFrame).toContain("Active cooldowns: 1 · Recent failovers: 1");
    expect(explorerFrame).toContain("! Cooldown google-ai-studio/gemma-4-31b-it (http_429, hits=2)");
    expect(explorerFrame).toContain("gemma-4-31b-it (2 routes · best 1M · min $0)");

    harness.findCommand("zero.explorer.group").run();
    harness.findCommand("zero.explorer.sort").run();
    harness.findCommand("zero.explorer.hidden").run();
    harness.pushSelectResult("reasoning");
    await harness.findCommand("zero.explorer.facets").run();

    const updatedExplorerFrame = await renderToText(() => panelRender!({ name: ZERO_PANEL_NAME, sessionID: "sess-1" }), 110, 26);
    expect(updatedExplorerFrame).toContain("Matrix: Group=exact_model · Sort=context_asc · Facets=reasoning · +hidden");

    await harness.findCommand("zero.toggle").run();
    await harness.findCommand("zero.policy.ceiling").run();
    await harness.findCommand("zero.policy.require-tools").run();
    await harness.findCommand("zero.policy.promos").run();
    await harness.findCommand("zero.policy.sandboxes").run();
    await harness.findCommand("zero.policy.caveats").run();
    await harness.findCommand("zero.policy.offline").run();
    await harness.findCommand("zero.policy.failover").run();
    await harness.findCommand("zero.cooldown.clear").run();
    await harness.findCommand("zero.registry.sync").run();

    expect(harness.policyPatches.length).toBe(8);
    expect(harness.clearedCooldownInputs).toEqual([{ all: true }]);
    expect(harness.getStats().syncCalls).toBe(1);

    const setupRoute = harness.routes.get(ZERO_SETUP_ROUTE_NAME);
    const explorerRoute = harness.routes.get(ZERO_ROUTE_NAME);
    const setupFrame = await renderToText(() => setupRoute!(), 110, 22);
    expect(setupFrame).toContain("OpenCode Zero — Setup Wizard ($0-First Workspace)");
    expect(setupFrame).toContain("2. Provider Pool: 1 zero-eligible · 1 billable/trap guarded");
    expect(setupFrame).toContain("+ OpenRouter (free_router) · 50 req/day free");
    expect(setupFrame).toContain("Esc: Back");
    const setupViaDataFrame = await renderToText(() => explorerRoute!({ data: { view: "setup" } }), 110, 22);
    expect(setupViaDataFrame).toContain("OpenCode Zero — Setup Wizard");
    expect(setupViaDataFrame).toContain("Esc: Back");

    if (typeof cleanup === "function") await cleanup();
  });

  test("binds Escape back-navigation on ExplorerView and SetupWizardView routes and restores prior route or home", async () => {
    const sessionHarness = createTuiHarness({ activeSessionID: "sess-42", panelOpenResult: false });
    const cleanupSession = await tuiPlugin.setup(sessionHarness.ctx);
    await flushMicrotasks();

    // Panel slot ExplorerView should NOT bind Escape or show route back hint
    const layersBeforePanel = sessionHarness.getKeymapLayers().length;
    const panelFrame = await renderToText(
      () => sessionHarness.slots.get("session.panel")!({ name: ZERO_PANEL_NAME, sessionID: "sess-42" }),
      110,
      26,
    );
    expect(panelFrame).not.toContain("Esc: Back");
    expect(sessionHarness.getKeymapLayers().length).toBe(layersBeforePanel);

    // Navigating session -> Explorer -> Setup preserves the non-Zero session route
    sessionHarness.findCommand("zero.open").run();
    sessionHarness.findCommand("zero.setup").run();
    expect(sessionHarness.navigations).toEqual([
      { type: "plugin", name: ZERO_ROUTE_NAME },
      { type: "plugin", name: ZERO_SETUP_ROUTE_NAME },
    ]);

    const setupFrame = await renderToText(() => sessionHarness.routes.get(ZERO_SETUP_ROUTE_NAME)!(), 110, 22);
    expect(setupFrame).toContain("Esc: Back");
    const setupEscLayer = sessionHarness.getKeymapLayers().at(-1);
    expect(setupEscLayer?.mode).toBe("base");
    const setupEscCmd = setupEscLayer?.commands?.find((cmd) => cmd.bind === "escape");
    expect(setupEscCmd).toBeDefined();
    setupEscCmd?.run();
    expect(sessionHarness.navigations.at(-1)).toEqual({ type: "session", sessionID: "sess-42" });

    // Re-open ExplorerView route and verify Escape returns to sess-42
    sessionHarness.findCommand("zero.open").run();
    const explorerFrame = await renderToText(() => sessionHarness.routes.get(ZERO_ROUTE_NAME)!(), 110, 26);
    expect(explorerFrame).toContain("Esc: Back");
    const explorerEscCmd = sessionHarness
      .getKeymapLayers()
      .at(-1)
      ?.commands?.find((cmd) => cmd.bind === "escape");
    expect(explorerEscCmd).toBeDefined();
    explorerEscCmd?.run();
    expect(sessionHarness.navigations.at(-1)).toEqual({ type: "session", sessionID: "sess-42" });
    if (typeof cleanupSession === "function") await cleanupSession();

    // Home fallback when no prior non-Zero route was recorded
    const homeHarness = createTuiHarness({ panelOpenResult: false });
    const cleanupHome = await tuiPlugin.setup(homeHarness.ctx);
    await flushMicrotasks();
    await renderToText(() => homeHarness.routes.get(ZERO_ROUTE_NAME)!(), 110, 26);
    homeHarness
      .getKeymapLayers()
      .at(-1)
      ?.commands?.find((cmd) => cmd.bind === "escape")
      ?.run();
    expect(homeHarness.navigations.at(-1)).toEqual({ type: "home" });
    if (typeof cleanupHome === "function") await cleanupHome();
  });

  test("SetupWizardView shows connected/unconfigured counts, /zero-connect, and c keybind dispatching provider.connect", async () => {
    const wizardProviders: readonly ProviderMeta[] = [
      {
        id: "openrouter/free",
        name: "OpenRouter Free",
        category: "free_router",
        status: "active",
        zeroEligible: true,
        billableRisk: false,
        aliases: ["openrouter"],
        caveats: ["rate_limited"],
        opencodeProviderId: "openrouter",
        envVars: ["OPENROUTER_API_KEY"],
        configured: true,
        visibleModelCount: 12,
        totalModelCount: 300,
        notes: "Connected router",
      },
      {
        id: "inferx",
        name: "InferX",
        category: "free_router",
        status: "active",
        zeroEligible: true,
        billableRisk: false,
        aliases: [],
        caveats: ["rate_limited"],
        opencodeProviderId: "inferx",
        envVars: ["INFERX_API_KEY"],
        configured: false,
        visibleModelCount: 0,
        totalModelCount: 0,
        notes: "Unconfigured router",
      },
      {
        id: "openrouter/auto",
        name: "OpenRouter Auto (Billable)",
        category: "billable_router",
        status: "billable",
        zeroEligible: false,
        billableRisk: true,
        aliases: ["openrouter-auto"],
        caveats: ["billable_routing"],
        configured: true,
        visibleModelCount: 0,
        totalModelCount: 1,
        notes: "Billable trap should never get positive checkmark",
      },
      {
        id: "commandcode-go",
        name: "CommandCode Go",
        category: "broken_trap",
        status: "broken",
        zeroEligible: false,
        billableRisk: false,
        aliases: ["commandcode"],
        caveats: ["cli_only_403"],
        configured: true,
        visibleModelCount: 0,
        totalModelCount: 2,
        notes: "Broken trap should never get positive checkmark",
      },
    ];

    const summary = summarizeProviders(wizardProviders);
    expect(summary.connected.map((p) => p.id)).toEqual(["openrouter/free"]);
    expect(summary.unconfiguredZero.map((p) => p.id)).toEqual(["inferx"]);
    expect(summary.billableOrTraps.map((p) => p.id)).toEqual(["openrouter/auto", "commandcode-go"]);

    const harness = createTuiHarness({ providers: wizardProviders });
    const cleanup = await tuiPlugin.setup(harness.ctx);
    await flushMicrotasks();

    const connectCmd = harness.findCommand("zero.connect");
    expect(connectCmd.slash?.name).toBe("zero-connect");
    connectCmd.run();
    expect(harness.dispatchedCommands).toEqual(["provider.connect"]);

    const setupFrame = await renderToText(() => harness.routes.get(ZERO_SETUP_ROUTE_NAME)!(), 110, 22);
    expect(setupFrame).toContain("Connected: 1 · Not Connected: 1");
    expect(setupFrame).toContain("✓ OpenRouter Free (12/300 models)");
    expect(setupFrame).not.toContain("✓ OpenRouter Auto");
    expect(setupFrame).not.toContain("✓ CommandCode Go");
    expect(setupFrame).toContain("InferX (free_router) · /connect:inferx · INFERX_API_KEY");
    expect(setupFrame).toContain("c: Connect Provider (/connect) · Esc: Back");

    const setupLayer = harness.getKeymapLayers().at(-1);
    const cBind = setupLayer?.commands?.find((cmd) => cmd.bind === "c");
    expect(cBind).toBeDefined();
    cBind?.run();
    expect(harness.dispatchedCommands).toEqual(["provider.connect", "provider.connect"]);
    if (typeof cleanup === "function") await cleanup();

    // Fallback toast when keymap.dispatch is unavailable
    const noDispatchHarness = createTuiHarness({ disableKeymapDispatch: true });
    const cleanupNoDispatch = await tuiPlugin.setup(noDispatchHarness.ctx);
    await flushMicrotasks();
    noDispatchHarness.findCommand("zero.connect").run();
    expect(
      noDispatchHarness.toasts.some((t) => t.message.includes("Run /connect or opencode auth login")),
    ).toBe(true);
    if (typeof cleanupNoDispatch === "function") await cleanupNoDispatch();
  });

  test("reactively syncs on model.updated, stateChanged, failoverTriggered and disposes all listeners/slots/routes on teardown", async () => {
    const harness = createTuiHarness({ activeSessionID: "sess-1" });
    const cleanup = await tuiPlugin.setup(harness.ctx);
    await flushMicrotasks();

    const footerRender = harness.slots.get("prompt.footer.status");
    const beforeFrame = await renderToText(() => footerRender!({ mode: "normal", showDetails: true }), 80, 4);
    expect(beforeFrame).toContain("[Zero $0 · 2/3]");

    harness.rpcListeners.get("stateChanged")?.({
      data: {
        reason: "policy_changed",
        state: makeState({ policy: { ...DEFAULT_ZERO_POLICY, priceCeiling: "0.25", offlineMode: true }, activeCooldowns: [SAMPLE_COOLDOWN] }),
      },
    });
    await flushMicrotasks();

    const afterStateFrame = await renderToText(() => footerRender!({ mode: "normal", showDetails: true }), 80, 4);
    expect(afterStateFrame).toContain("[Zero ≤$0.25 · 2/3 · 1 cd · offline]");

    const callsBeforeFailover = harness.getStats().getStateCalls;
    harness.rpcListeners.get("failoverTriggered")?.({ data: { event: SAMPLE_FAILOVER } });
    await flushMicrotasks();
    expect(harness.getStats().getStateCalls).toBeGreaterThan(callsBeforeFailover);
    expect(harness.toasts.some((t) => t.variant === "warning" && t.message.includes("google-ai-studio/gemma-4-31b-it -> openrouter/google/gemma-4-31b-it:free"))).toBe(true);

    const callsBeforeModelUpdate = harness.getStats().listCatalogCalls;
    harness.dataListeners.get("model.updated")?.({ type: "model.updated" });
    await flushMicrotasks();
    expect(harness.getStats().listCatalogCalls).toBeGreaterThan(callsBeforeModelUpdate);

    if (typeof cleanup === "function") await cleanup();
    expect(harness.dataListeners.size).toBe(0);
    expect(harness.rpcListeners.size).toBe(0);
    expect(harness.slots.size).toBe(0);
    expect(harness.routes.size).toBe(0);
  });

  test("surfaces RPC and session errors cleanly via lastError and error toasts", async () => {
    const harness = createTuiHarness({ activeSessionID: "sess-1", failRpc: true, failSwitch: true, failCreate: true });
    const cleanup = await tuiPlugin.setup(harness.ctx);
    await flushMicrotasks();

    await harness.findCommand("zero.toggle").run();
    await harness.findCommand("zero.policy.ceiling").run();
    await harness.findCommand("zero.cooldown.clear").run();
    await harness.findCommand("zero.registry.sync").run();

    expect(harness.toasts.filter((t) => t.variant === "error").length).toBeGreaterThanOrEqual(4);
    const panelRender = harness.slots.get("session.panel");
    const errFrame = await renderToText(() => panelRender!({ name: ZERO_PANEL_NAME, sessionID: "sess-1" }), 100, 20);
    expect(errFrame).toContain("Error:");
    if (typeof cleanup === "function") await cleanup();
  });
});
