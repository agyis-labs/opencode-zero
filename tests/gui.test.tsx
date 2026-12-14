import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import * as pluginRpc from "@opencode/plugin/rpc";
import { Window } from "happy-dom";
import {
  buildProviderSetupSnippet,
  connectProviderInHost,
  copyProviderSetupSnippet,
  openExternalDocsUrl,
  setDefaultModelForNewChats,
  startChatWithModel,
  switchActiveModel,
} from "../src/gui/model-actions.ts";
import {
  buildComposerPillView,
  buildTitlebarItemView,
  DEFAULT_EXPLORER_FACETS,
  formatCaveatLabel,
  formatContextWindow,
  formatCooldownRemaining,
  formatDefaultModel,
  formatEffectiveCost,
  formatProviderCategoryLabel,
  formatTierLabel,
  isTrapProvider,
  toggleExplorerFacet,
} from "../src/gui/types.ts";
import {
  DEFAULT_ZERO_POLICY,
  type CatalogEntry,
  type CooldownEntry,
  type FailoverEvent,
  type ProviderMeta,
  type ZeroPolicy,
  type ZeroState,
} from "../src/shared/types.ts";

const ROOT = resolve(import.meta.dir, "..");

function makeEntry(
  overrides: Partial<CatalogEntry> & Pick<CatalogEntry, "providerID" | "modelID" | "name" | "familyID">,
): CatalogEntry {
  return {
    key: `${overrides.providerID}/${overrides.modelID}`,
    tier: "free", isFreePromotion: false, inputCostPerMillion: 0, outputCostPerMillion: 0, effectiveCostPerMillion: 0,
    contextLimit: 131_072, outputLimit: 8_192, releaseDate: "2026-03-01",
    capabilities: ["chat", "tool_use", "vision"], supportsTools: true, providerCategory: "free_router",
    badges: ["free_router"], variants: [], visible: true, visibilityReason: "zero_tier", inCooldown: false, caveats: [],
    ...overrides,
  };
}

const SAMPLE_ENTRIES: readonly CatalogEntry[] = [
  makeEntry({ providerID: "openrouter", modelID: "google/gemma-4-31b-it:free", name: "Gemma 4 31B Free", familyID: "gemma-4-31b-it", variants: ["default"] }),
  makeEntry({
    providerID: "google-ai-studio", modelID: "gemini-2.5-flash-sandbox", name: "Gemini 2.5 Flash Sandbox", familyID: "gemini-2.5-flash",
    tier: "promo_free", isFreePromotion: true, contextLimit: 1_048_576, releaseDate: "2026-04-01",
    capabilities: ["chat", "tool_use", "vision", "reasoning"], providerCategory: "free_sandbox", badges: ["free_sandbox"],
    visibilityReason: "free_promotion", inCooldown: true, cooldownUntil: Date.now() + 30_000, caveats: ["privacy_logging", "regional_restriction"],
  }),
  makeEntry({
    providerID: "groq", modelID: "deepseek-r1-cheap", name: "DeepSeek R1 Cheap", familyID: "deepseek-r1",
    tier: "low_cost", inputCostPerMillion: 0.05, outputCostPerMillion: 0.09, effectiveCostPerMillion: 0.09,
    contextLimit: 262_144, releaseDate: "2025-12-01", capabilities: ["chat", "reasoning"], supportsTools: false,
    badges: [], visibilityReason: "within_price_ceiling",
  }),
];

const SAMPLE_PROVIDERS: readonly ProviderMeta[] = [
  { id: "openrouter", name: "OpenRouter Free", category: "free_router", status: "active", zeroEligible: true, billableRisk: false, aliases: ["openrouter"], quotaSummary: "50 req/day free tier", caveats: ["rate_limited"], docsUrl: "https://openrouter.ai/docs", signupUrl: "https://openrouter.ai/keys", opencodeProviderId: "openrouter", authMethod: "builtin_connect", envVars: ["OPENROUTER_API_KEY"], noCardRequired: true, configured: true, visibleModelCount: 1, totalModelCount: 2, notes: "Use :free suffix models for $0 routing." },
  { id: "google-ai-studio", name: "Google AI Studio", category: "free_sandbox", status: "caveated", zeroEligible: true, billableRisk: false, aliases: ["gemini"], quotaSummary: "15 RPM sandbox", caveats: ["privacy_logging", "regional_restriction"], docsUrl: "https://aistudio.google.com", signupUrl: "https://aistudio.google.com/apikey", opencodeProviderId: "google", authMethod: "builtin_connect", envVars: ["GEMINI_API_KEY"], noCardRequired: true, configured: false, visibleModelCount: 0, totalModelCount: 0, notes: "Free developer sandbox with EU/UK regional limits." },
  { id: "zenmux", name: "ZenMux", category: "broken_trap", status: "broken", zeroEligible: false, billableRisk: true, aliases: [], caveats: ["web_only"], docsUrl: "https://example.com/zenmux", configured: false, visibleModelCount: 0, totalModelCount: 0, notes: "Web-only trap; API requests fail." },
  { id: "paid-router", name: "Paid Router", category: "billable_router", status: "billable", zeroEligible: false, billableRisk: true, aliases: [], caveats: ["billable_routing"], configured: false, visibleModelCount: 0, totalModelCount: 0, notes: "Billable API router excluded from Beginner $0." },
];

const SAMPLE_COOLDOWN: CooldownEntry = {
  key: "openrouter/google/gemma-4-31b-it:free", providerID: "openrouter", modelID: "google/gemma-4-31b-it:free",
  reason: "http_429", statusCode: 429, startedAt: 1_000, expiresAt: Date.now() + 90_000, hitCount: 2,
};

const SAMPLE_FAILOVER: FailoverEvent = {
  id: "fo-1", timestamp: 2_000, sessionID: "sess-1", fromProviderID: "openrouter", fromModelID: "google/gemma-4-31b-it:free",
  toProviderID: "google-ai-studio", toModelID: "gemma-4-31b-it", reason: "http_429", statusCode: 429, familyID: "gemma-4-31b-it", action: "switch_model",
};

function makeState(overrides: Partial<ZeroState> = {}): ZeroState {
  return {
    policy: DEFAULT_ZERO_POLICY,
    defaultModel: { providerID: "openrouter", modelID: "google/gemma-4-31b-it:free" },
    registryVersion: "1.2.0",
    registrySource: "remote",
    registryUpdatedAt: "2026-04-01T00:00:00Z",
    totalModels: SAMPLE_ENTRIES.length,
    visibleModels: SAMPLE_ENTRIES.length,
    activeCooldowns: [SAMPLE_COOLDOWN],
    recentFailovers: [SAMPLE_FAILOVER],
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 16; i += 1) {
    await Promise.resolve();
  }
}

function clickButtonByText(root: ParentNode, text: string): void {
  const buttons = Array.from(root.querySelectorAll("button")) as HTMLButtonElement[];
  const target = buttons.find((b) => b.textContent?.trim() === text);
  expect(target).toBeDefined();
  target?.click();
}

describe("GUI pure helpers and adaptive model switching", () => {
  test("formats tiers, contexts, costs, caveats, cooldowns, facets, and ComposerPill views", () => {
    expect(formatDefaultModel(makeState({ defaultModel: undefined }))).toBe("Not set");
    expect(formatDefaultModel(makeState({ defaultModel: { providerID: "openrouter", modelID: "m1", variant: "high" } }))).toBe("openrouter/m1 (high)");
    expect(formatContextWindow(0)).toBe("n/a");
    expect(formatContextWindow(512)).toBe("512");
    expect(formatContextWindow(131_072)).toBe("131K");
    expect(formatContextWindow(1_000_000)).toBe("1M");
    expect(formatContextWindow(1_500_000)).toBe("1.5M");
    expect(formatEffectiveCost(0)).toBe("$0");
    expect(formatEffectiveCost(0.1)).toBe("$0.10/1M");

    const tiers: ReadonlyArray<readonly [Parameters<typeof formatTierLabel>[0], string]> = [
      ["free", "$0 Free"], ["promo_free", "Promo $0"], ["plan_included", "Plan-Included"],
      ["unbilled", "Unbilled"], ["low_cost", "Low-Cost"], ["paid", "Paid"], ["broken", "Broken Trap"],
    ];
    for (const [t, label] of tiers) expect(formatTierLabel(t)).toBe(label);

    const cats: ReadonlyArray<readonly [Parameters<typeof formatProviderCategoryLabel>[0], string]> = [
      ["free_router", "Free Router"], ["billable_router", "Billable Router"], ["free_sandbox", "Free Sandbox"],
      ["plan_included", "Plan-Included"], ["unbilled", "Unbilled / Local"],
      ["broken_trap", "Broken Trap"], ["discontinued_trap", "Discontinued Trap"],
    ];
    for (const [c, label] of cats) expect(formatProviderCategoryLabel(c)).toBe(label);

    const caveats: ReadonlyArray<readonly [string, string]> = [
      ["privacy_logging", "Privacy Logging"], ["regional_restriction", "Regional Caveat"],
      ["cli_only_403", "CLI Only (403)"], ["non_commercial", "Non-Commercial"],
      ["phone_verification", "Phone Required"], ["web_only", "Web Only"],
      ["rate_limited", "Rate Limited"], ["billable_routing", "Billable Routing"],
      ["plan_quota", "Plan Quota"], ["discontinued_free_tier", "Free Tier Ended"],
      ["oauth_revoked", "OAuth Revoked"], ["terms_restriction", "Terms Restriction"],
      ["custom_tag", "custom_tag"],
    ];
    for (const [raw, label] of caveats) expect(formatCaveatLabel(raw)).toBe(label);

    expect(isTrapProvider(SAMPLE_PROVIDERS[2]!)).toBe(true);
    expect(isTrapProvider(SAMPLE_PROVIDERS[0]!)).toBe(false);
    expect(formatCooldownRemaining(1000, 2000)).toBe("expired");
    expect(formatCooldownRemaining(15_000, 1000)).toBe("14s");
    expect(formatCooldownRemaining(130_000, 1000)).toBe("3m");

    const f1 = toggleExplorerFacet(DEFAULT_EXPLORER_FACETS, "tools");
    expect(f1.tools).toBe(true);
    expect(toggleExplorerFacet(f1, "tools").tools).toBeUndefined();
    expect(toggleExplorerFacet(DEFAULT_EXPLORER_FACETS, "includeSandboxes").includeSandboxes).toBe(false);
    expect(toggleExplorerFacet(DEFAULT_EXPLORER_FACETS, "includeCaveats").includeCaveats).toBe(false);

    const noop = () => undefined;
    const pill = buildComposerPillView({
      state: makeState(), activeEntry: SAMPLE_ENTRIES[0],
      onOpenDialog: noop, onTogglePolicy: noop, onOpenSidePanel: noop,
      onSyncRegistry: noop, onOpenSettings: noop, onFailoverNext: noop, onClearCooldowns: noop,
    });
    expect(pill.label).toBe("$0 Free · 131K · 1 cd");
    expect(pill.tone).toBe("warning");
    expect(pill.rows?.map((r) => r.id)).toEqual([
      "open-dialog", "toggle-policy", "open-panel", "failover-next", "clear-cooldowns", "open-settings", "sync-registry",
    ]);

    const tb = buildTitlebarItemView(makeState(), false, noop);
    expect(tb).toMatchObject({ id: "zero-status", icon: "models", pressed: true, busy: false, label: "$0 · 3/3 · 1 cd" });
    const tbOff = buildTitlebarItemView(makeState({ policy: { ...DEFAULT_ZERO_POLICY, enabled: false }, activeCooldowns: [] }), true, noop);
    expect(tbOff).toMatchObject({ pressed: false, busy: true, label: "Zero Off · 3/3" });

    const offPill = buildComposerPillView({
      state: makeState({ policy: { ...DEFAULT_ZERO_POLICY, enabled: false }, activeCooldowns: [] }),
      onOpenDialog: noop, onTogglePolicy: noop, onSyncRegistry: noop, onOpenSettings: noop,
    });
    expect(offPill.label).toBe("Zero Off · 3 models");
    expect(offPill.tone).toBeUndefined();
  });

  test("adaptive switchActiveModel prefers composer.setModel (v2.6+) and falls back to session.switchModel (v2.5.1)", async () => {
    const composerCalls: Array<Record<string, unknown>> = [], sessionCalls: Array<Record<string, unknown>> = [];
    const v26 = await switchActiveModel(
      { screen: { composer: { setModel: (m) => (composerCalls.push(m), true) } }, sessionClient: { switchModel: async (i) => { sessionCalls.push(i); } }, currentSessionID: "sess-1" },
      { providerID: "openrouter", modelID: "google/gemma-4-31b-it:free", variant: "high" },
    );
    expect(v26).toEqual({ ok: true, via: "composer" });
    expect(composerCalls).toEqual([{ providerID: "openrouter", modelID: "google/gemma-4-31b-it:free", variant: "high" }]);
    expect(sessionCalls.length).toBe(0);

    const fallbackFalse = await switchActiveModel(
      { screen: { composer: { setModel: () => false } }, sessionClient: { switchModel: async (i) => { sessionCalls.push(i); } }, currentSessionID: "sess-2" },
      { providerID: "groq", modelID: "llama-3.3-70b" },
    );
    expect(fallbackFalse).toEqual({ ok: true, via: "session" });
    expect(sessionCalls[0]).toEqual({ sessionID: "sess-2", model: { id: "llama-3.3-70b", providerID: "groq" } });

    const fallbackAbsent = await switchActiveModel(
      { sessionClient: { switchModel: async (i) => { sessionCalls.push(i); } } },
      { providerID: "groq", modelID: "llama-3.3-70b", sessionID: "sess-3" },
    );
    expect(fallbackAbsent).toEqual({ ok: true, via: "session" });
    expect(sessionCalls[1]?.sessionID).toBe("sess-3");
    expect((await switchActiveModel({}, { providerID: "groq", modelID: "m" })).via).toBe("none");
  });

  test("setDefaultModelForNewChats, startChatWithModel, and openExternalDocsUrl enforce contracts", async () => {
    const defaultCalls: Array<Record<string, unknown>> = [];
    const res = await setDefaultModelForNewChats(
      async (input) => (defaultCalls.push(input as Record<string, unknown>), { providerID: input.providerID, modelID: input.modelID, appliedToSession: true }),
      { providerID: "openrouter", modelID: "gemma:free", variant: "fast", sessionID: "s1" },
    );
    expect(res.appliedToSession).toBe(true);
    expect(defaultCalls[0]).toEqual({ providerID: "openrouter", modelID: "gemma:free", variant: "fast", sessionID: "s1" });

    const createdPayloads: Array<Record<string, unknown>> = [], switchedPayloads: Array<Record<string, unknown>> = [];
    const started = await startChatWithModel(
      {
        create: async (i) => (createdPayloads.push((i ?? {}) as Record<string, unknown>), { id: "sess-new" }),
        switchModel: async (i) => { switchedPayloads.push(i as Record<string, unknown>); },
      },
      { providerID: "openrouter", modelID: "gemma:free", title: "Zero Chat" },
    );
    expect(started).toEqual({ ok: true, sessionID: "sess-new" });
    expect(createdPayloads[0]).toEqual({ title: "Zero Chat", model: { id: "gemma:free", providerID: "openrouter" } });
    expect(switchedPayloads[0]).toEqual({ sessionID: "sess-new", model: { id: "gemma:free", providerID: "openrouter" } });
    expect((await startChatWithModel(undefined, { providerID: "p", modelID: "m" })).ok).toBe(false);

    const opened: string[] = [];
    expect(openExternalDocsUrl({ openExternal: (u) => opened.push(u) }, "https://openrouter.ai")).toBe(true);
    expect(openExternalDocsUrl({ openExternal: (u) => opened.push(u) }, "javascript:alert(1)")).toBe(false);
    expect(openExternalDocsUrl(undefined, "https://openrouter.ai")).toBe(false);
    expect(opened).toEqual(["https://openrouter.ai"]);
  });
});

describe("Mounted Desktop GUI Cockpit (dist/gui-experimental.cjs + solid-js/web + happy-dom)", () => {
  let happyWindow: Window | undefined;
  let prevDocument: typeof globalThis.document | undefined;
  let prevWindow: typeof globalThis.window | undefined;
  let prevHTMLElement: typeof globalThis.HTMLElement | undefined;
  let solidRuntime: { readonly createSignal: <T>(v: T) => [() => T, (v: T | ((p: T) => T)) => T] };
  let solidWebClient: { readonly render: (code: () => unknown, element: HTMLElement) => () => void; readonly insert: (parent: Node, accessor: unknown) => void };
  let loadGuiPlugin: () => {
    readonly plugin: { readonly setup: (ctx: unknown) => (() => void) | void };
    readonly tokens: { readonly Panel: unknown; readonly ComposerPill: unknown; readonly Command: unknown; readonly SettingsPage: unknown; readonly TitlebarItem: unknown; readonly MenuItem: unknown };
  };

  beforeAll(() => {
    const buildProc = Bun.spawnSync(["bun", "run", "build"], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    expect(buildProc.exitCode).toBe(0);

    happyWindow = new Window();
    prevDocument = globalThis.document;
    prevWindow = globalThis.window;
    prevHTMLElement = globalThis.HTMLElement;
    Object.assign(globalThis, { window: happyWindow, document: happyWindow.document, HTMLElement: happyWindow.HTMLElement });

    const nodeRequire = createRequire(import.meta.url);
    const solidClient = nodeRequire(resolve(ROOT, "node_modules/solid-js/dist/solid.cjs")) as typeof solidRuntime;
    solidRuntime = solidClient;
    const webSource = readFileSync(resolve(ROOT, "node_modules/solid-js/web/dist/web.cjs"), "utf8");
    const webModule: { exports: unknown } = { exports: {} };
    (new Function("require", "module", "exports", webSource) as (r: (s: string) => unknown, m: { exports: unknown }, e: unknown) => void)(
      (spec: string) => (spec === "solid-js" ? solidClient : nodeRequire(spec)),
      webModule,
      webModule.exports,
    );
    solidWebClient = webModule.exports as typeof solidWebClient;
    const bundleSource = readFileSync(resolve(ROOT, "dist/gui-experimental.cjs"), "utf8");

    loadGuiPlugin = () => {
      const tokens = {
        Panel: { kind: "registry", id: "panel" } as const,
        ComposerPill: { kind: "registry", id: "composer.pill" } as const,
        Command: { kind: "registry", id: "command" } as const,
        SettingsPage: { kind: "registry", id: "settings.page" } as const,
        TitlebarItem: { kind: "registry", id: "titlebar.item" } as const,
        MenuItem: { kind: "registry", id: "menu.item" } as const,
      };
      const customRequire = (spec: string): unknown => {
        if (spec === "@opencode/plugin/gui") return { Plugin: { define: (d: unknown) => d }, ...tokens };
        if (spec === "@opencode/plugin/rpc") return pluginRpc;
        if (spec === "solid-js") return solidClient;
        if (spec === "solid-js/web") return solidWebClient;
        return nodeRequire(spec);
      };
      const cjsModule: { exports: unknown } = { exports: {} };
      (new Function("require", "module", "exports", bundleSource) as (r: (s: string) => unknown, m: { exports: unknown }, e: unknown) => void)(
        customRequire,
        cjsModule,
        cjsModule.exports,
      );
      const plugin = (cjsModule.exports as { readonly default: { readonly setup: (ctx: unknown) => (() => void) | void } }).default;
      return { plugin, tokens };
    };
  });

  afterAll(() => {
    Object.assign(globalThis, { window: prevWindow, document: prevDocument, HTMLElement: prevHTMLElement });
    void happyWindow?.close();
  });

  function mountInDom(renderFn: () => unknown): { readonly root: HTMLDivElement; readonly dispose: () => void } {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const disposeSolid = solidWebClient.render(renderFn, root);
    return { root, dispose: () => { disposeSolid(); root.remove(); } };
  }

  function createInteractiveHost(options?: {
    readonly state?: ZeroState;
    readonly composerSetModelResult?: boolean | "absent";
    readonly composerModel?: { readonly providerID: string; readonly modelID: string };
    readonly failSync?: boolean;
    readonly noSession?: boolean;
    readonly emptyServers?: boolean;
    readonly location?: { readonly directory: string };
  }) {
    const policyPatches: Array<Partial<ZeroPolicy>> = [], defaultModelCalls: Array<Record<string, unknown>> = [];
    const clearCooldownCalls: Array<Record<string, unknown>> = [], failoverCalls: Array<Record<string, unknown>> = [];
    const syncCalls: Array<Record<string, unknown>> = [], rpcCallOptions: Array<Record<string, unknown> | undefined> = [];
    const composerSetModelCalls: Array<Record<string, unknown>> = [], sessionSwitchCalls: Array<Record<string, unknown>> = [];
    const sessionCreateCalls: Array<Record<string, unknown>> = [], openedUrls: string[] = [], copiedTexts: string[] = [], commandRuns: string[] = [], settingsOpened: string[] = [];
    const layoutOpenCalls: Array<{ readonly key: string; readonly session: unknown; readonly options?: unknown }> = [];
    const toasts: Array<{ readonly title: string; readonly description?: string }> = [];
    const contributions = new Map<unknown, unknown>(), contributionLists = new Map<unknown, unknown[]>();
    const dialogRenderers: Array<(handle: { readonly close: () => void }) => unknown> = [];

    const mountSlot = (parent: HTMLElement, getVal: () => unknown): void => {
      const slot = document.createElement("div");
      solidWebClient.insert(slot, getVal);
      parent.appendChild(slot);
    };
    const makeBox = (tag: string, role?: string) => (props: Record<string, unknown>) => {
      const el = document.createElement(tag);
      if (role !== undefined) el.setAttribute("role", role);
      if (typeof props.id === "string") el.setAttribute("data-setting-id", props.id);
      if (typeof props.title === "string") el.appendChild(document.createTextNode(`${props.title} `));
      mountSlot(el, () => props.actions); mountSlot(el, () => props.children); mountSlot(el, () => props.footer);
      return el;
    };
    const ui = {
      Dialog: makeBox("section", "dialog"), SettingsLayout: makeBox("section"), SettingsSection: makeBox("section"), SettingsRow: makeBox("div"),
      Button: (props: Record<string, unknown>) => {
        const btn = document.createElement("button"); btn.type = "button";
        btn.addEventListener("click", (ev) => {
          if (props.disabled === true || props.busy === true) return;
          if (typeof props.onClick === "function") (props.onClick as (e: Event) => void)(ev);
        });
        solidWebClient.insert(btn, () => props.children);
        return btn;
      },
      Switch: (props: Record<string, unknown>) => {
        const label = document.createElement("label"), input = document.createElement("input");
        input.type = "checkbox"; input.setAttribute("aria-label", String(props.label ?? "")); input.checked = Boolean(props.checked);
        input.addEventListener("change", () => { if (typeof props.onChange === "function") (props.onChange as (c: boolean) => void)(input.checked); });
        label.appendChild(input); label.appendChild(document.createTextNode(String(props.label ?? "")));
        return label;
      },
      Select: (props: Record<string, unknown>) => {
        const sel = document.createElement("select"); sel.setAttribute("aria-label", String(props.label ?? ""));
        for (const opt of (props.options ?? []) as ReadonlyArray<{ readonly value: string; readonly label: string }>) {
          const o = document.createElement("option"); o.value = opt.value; o.textContent = opt.label;
          if (opt.value === props.value) o.selected = true;
          sel.appendChild(o);
        }
        sel.value = String(props.value ?? "");
        sel.addEventListener("change", () => { if (typeof props.onChange === "function") (props.onChange as (v: string) => void)(sel.value); });
        return sel;
      },
    };

    const activeComposerModel = options?.composerModel ?? { providerID: "openrouter", modelID: "google/gemma-4-31b-it:free" };
    const composer = options?.composerSetModelResult === "absent"
      ? { model: () => activeComposerModel }
      : { model: () => activeComposerModel, setModel: (m: Record<string, unknown>) => (composerSetModelCalls.push(m), options?.composerSetModelResult ?? true) };
    const screen = { composer };
    const session = { id: "sess-active", ...(options?.location !== undefined ? { location: options.location } : {}) };
    const [currentSession, setCurrentSession] = solidRuntime.createSignal<typeof session | undefined>(options?.noSession ? undefined : session);
    const [panelOpenState, setPanelOpenState] = solidRuntime.createSignal(false);
    const [serverConnected, setServerConnected] = solidRuntime.createSignal(true);

    const makeMockClient = (initialState: ZeroState) => {
      let clientState = initialState, getStateCount = 0;
      const clientListeners = new Map<string, (event: { readonly data: unknown }) => void>();
      return {
        listeners: clientListeners,
        getStateCount: () => getStateCount,
        session: {
          create: async (input: Record<string, unknown>) => (sessionCreateCalls.push(input), { id: "sess-created-1" }),
          switchModel: async (input: Record<string, unknown>) => { sessionSwitchCalls.push(input); },
        },
        rpc: () => ({
          getState: async (_i?: unknown, reqOpts?: Record<string, unknown>) => (getStateCount += 1, rpcCallOptions.push(reqOpts), clientState),
          setPolicy: async (patch: Partial<ZeroPolicy>, reqOpts?: Record<string, unknown>) => {
            rpcCallOptions.push(reqOpts); policyPatches.push(patch);
            clientState = { ...clientState, policy: { ...clientState.policy, ...patch } };
            return clientState;
          },
          setDefaultModel: async (input: Record<string, unknown>, reqOpts?: Record<string, unknown>) => {
            rpcCallOptions.push(reqOpts); defaultModelCalls.push(input);
            clientState = { ...clientState, defaultModel: { providerID: String(input.providerID), modelID: String(input.modelID) } };
            return { providerID: String(input.providerID), modelID: String(input.modelID), appliedToSession: true };
          },
          listCatalog: async (_i?: unknown, reqOpts?: Record<string, unknown>) => (rpcCallOptions.push(reqOpts), {
            totalModels: SAMPLE_ENTRIES.length, visibleModels: SAMPLE_ENTRIES.length, groupBy: "flat", sortBy: "context_desc",
            groups: [{ id: "all", label: "All Models", axis: "flat", poolSize: SAMPLE_ENTRIES.length, bestContextLimit: 1_048_576, lowestEffectiveCost: 0, entries: SAMPLE_ENTRIES }],
          }),
          listProviders: async (_i?: unknown, reqOpts?: Record<string, unknown>) => (rpcCallOptions.push(reqOpts), { schemaVersion: "1.2.0", updatedAt: "2026-04-01T00:00:00Z", providers: SAMPLE_PROVIDERS }),
          clearCooldown: async (input: Record<string, unknown>, reqOpts?: Record<string, unknown>) => {
            rpcCallOptions.push(reqOpts); clearCooldownCalls.push(input);
            clientState = { ...clientState, activeCooldowns: [] };
            return { clearedCount: 1, remainingCooldowns: [] };
          },
          failoverNext: async (input: Record<string, unknown>, reqOpts?: Record<string, unknown>) => (rpcCallOptions.push(reqOpts), failoverCalls.push(input), { switched: true, event: SAMPLE_FAILOVER }),
          syncRegistry: async (input: Record<string, unknown>, reqOpts?: Record<string, unknown>) => {
            rpcCallOptions.push(reqOpts); syncCalls.push(input);
            if (options?.failSync === true) throw new Error("network unavailable");
            return { updated: true, schemaVersion: "1.3.0", updatedAt: "2026-04-02T00:00:00Z", source: "remote", providerCount: 21, familyCount: 53 };
          },
          events: { on: (name: string, cb: (event: { readonly data: unknown }) => void) => (clientListeners.set(name, cb), () => clientListeners.delete(name)) },
        }),
      };
    };

    const initialClient = makeMockClient(options?.state ?? makeState());
    const [activeClient, setActiveClient] = solidRuntime.createSignal(initialClient);
    const ctx = {
      id: "@agyis-labs/opencode-zero", signal: new AbortController().signal,
      add: (registry: unknown, item: unknown) => {
        contributions.set(registry, item);
        const list = contributionLists.get(registry) ?? [];
        list.push(item); contributionLists.set(registry, list);
        return () => { contributions.delete(registry); const idx = list.indexOf(item); if (idx >= 0) list.splice(idx, 1); };
      },
      screen: { current: () => (currentSession() !== undefined ? screen : undefined) },
      sessions: { current: () => currentSession() },
      servers: { list: () => (options?.emptyServers ? [] : ["sidecar"]), get: (id: string) => (id === "sidecar" ? { id: "sidecar", connected: serverConnected(), client: activeClient() } : undefined) },
      system: {
        openExternal: (url: string) => { openedUrls.push(url); },
        copy: async (text: string) => { copiedTexts.push(text); },
      },
      commands: {
        run: (id: string) => {
          commandRuns.push(id);
          return id === "provider.connect";
        },
      },
      get client() { return activeClient(); },
      dialogs: { open: (renderFn: (handle: { readonly close: () => void }) => unknown) => (dialogRenderers.push(renderFn), { close: () => undefined }) },
      layout: {
        settings: (id: string) => { settingsOpened.push(id); },
        open: (key: string, targetSession: unknown, openOpts?: unknown) => { layoutOpenCalls.push({ key, session: targetSession, options: openOpts }); },
        state: () => (panelOpenState() ? "visible" : "closed"),
      },
      toast: { show: (toast: { readonly title: string; readonly description?: string }) => (toasts.push(toast), { dismiss: () => undefined }) },
      ui,
    };
    return {
      ctx, screen, session, contributions, contributionLists, listeners: initialClient.listeners, dialogRenderers,
      policyPatches, defaultModelCalls, clearCooldownCalls, failoverCalls, syncCalls, rpcCallOptions,
      composerSetModelCalls, sessionSwitchCalls, sessionCreateCalls, layoutOpenCalls, openedUrls, copiedTexts, commandRuns, settingsOpened, toasts,
      makeMockClient, setActiveClient, setCurrentSession, setPanelOpenState, setServerConnected, initialClient,
    };
  }

  test("Side Panel mounts all 3 tabs (Explorer, Pools & Health, Setup Wizard) with live facets and actions", async () => {
    const { plugin, tokens } = loadGuiPlugin();
    expect("id" in plugin).toBe(false);

    const host = createInteractiveHost({
      composerModel: { providerID: "groq", modelID: "deepseek-r1-cheap" },
    });
    const cleanup = plugin.setup(host.ctx);
    await flushMicrotasks();

    const panel = host.contributions.get(tokens.Panel) as {
      readonly region: string;
      readonly list: (i: { readonly open: readonly string[] }) => ReadonlyArray<{ readonly id: string; readonly draggable?: boolean }>;
      readonly render: (props: Record<string, unknown>) => unknown;
    };
    expect(panel.region).toBe("side");
    expect(panel.list({ open: ["workspace"] })[0]?.draggable).toBe(true);
    expect(panel.list({ open: [] })).toEqual([]);

    const { root, dispose } = mountInDom(() => panel.render({ screen: host.screen, session: host.session }));

    expect(root.querySelector('[data-testid="zero-explorer-tab"]')).not.toBeNull();
    expect(root.textContent ?? "").toContain("Gemma 4 31B Free");
    expect(root.textContent ?? "").toContain("Gemini 2.5 Flash Sandbox");
    expect(root.textContent ?? "").toContain("DeepSeek R1 Cheap");
    expect(root.textContent ?? "").toContain("Privacy Logging");
    expect(root.textContent ?? "").toContain("Regional Caveat");

    const searchInput = root.querySelector('[data-testid="zero-explorer-search"]') as HTMLInputElement;
    searchInput.value = "deepseek";
    searchInput.dispatchEvent(new window.Event("input", { bubbles: true, composed: true }));
    expect(root.textContent ?? "").toContain("DeepSeek R1 Cheap");
    expect(root.textContent ?? "").not.toContain("Gemma 4 31B Free");
    searchInput.value = "no-such-model-xyz";
    searchInput.dispatchEvent(new window.Event("input", { bubbles: true, composed: true }));
    expect(root.querySelector('[data-testid="zero-explorer-empty"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="zero-explorer-groups"]')).toBeNull();
    searchInput.value = "";
    searchInput.dispatchEvent(new window.Event("input", { bubbles: true, composed: true }));

    const facet1m = root.querySelector('[data-testid="zero-facet-minContext1m"]') as HTMLButtonElement;
    facet1m.click();
    expect(facet1m.getAttribute("aria-pressed")).toBe("true");
    expect(root.textContent ?? "").toContain("Gemini 2.5 Flash Sandbox");
    expect(root.textContent ?? "").not.toContain("Gemma 4 31B Free");
    facet1m.click();

    const facetZero = root.querySelector('[data-testid="zero-facet-zeroOnly"]') as HTMLButtonElement;
    facetZero.click();
    expect(root.textContent ?? "").not.toContain("DeepSeek R1 Cheap");
    facetZero.click();

    const groupSelect = root.querySelector('select[aria-label="Group by"]') as HTMLSelectElement;
    groupSelect.value = "provider";
    groupSelect.dispatchEvent(new window.Event("change", { bubbles: true }));
    expect(root.textContent ?? "").toContain("OpenRouter Free");

    const sortSelect = root.querySelector('select[aria-label="Sort by"]') as HTMLSelectElement;
    sortSelect.value = "price_asc";
    sortSelect.dispatchEvent(new window.Event("change", { bubbles: true }));
    expect(sortSelect.options.length).toBe(7);

    const gemmaCard = root.querySelector('[data-testid="zero-model-card-openrouter/google/gemma-4-31b-it:free"]') as HTMLElement;
    clickButtonByText(gemmaCard, "Use Model");
    await flushMicrotasks();
    expect(host.composerSetModelCalls[0]?.modelID).toBe("google/gemma-4-31b-it:free");

    clickButtonByText(gemmaCard, "Set Default");
    await flushMicrotasks();
    expect(host.defaultModelCalls[0]?.modelID).toBe("google/gemma-4-31b-it:free");

    clickButtonByText(gemmaCard, "New Chat");
    await flushMicrotasks();
    expect(host.sessionCreateCalls.length).toBe(1);
    expect(host.sessionSwitchCalls[0]?.sessionID).toBe("sess-created-1");

    // Tab 2: Pools & Health
    (root.querySelector('[data-testid="zero-tab-pools"]') as HTMLButtonElement).click();
    const poolsTab = root.querySelector('[data-testid="zero-pools-tab"]') as HTMLElement;
    expect(poolsTab).not.toBeNull();
    expect(poolsTab.textContent ?? "").toContain("http_429");
    expect(poolsTab.textContent ?? "").toContain("google-ai-studio/gemma-4-31b-it");

    clickButtonByText(poolsTab, "Failover Next");
    await flushMicrotasks();
    expect(host.failoverCalls[0]?.fromProviderID).toBe("groq");

    clickButtonByText(poolsTab, "Clear Cooldown");
    await flushMicrotasks();
    expect(host.clearCooldownCalls[0]).toEqual({ key: SAMPLE_COOLDOWN.key });
    expect(poolsTab.querySelector('[data-testid="zero-cooldowns-empty"]')).not.toBeNull();
    expect(poolsTab.textContent ?? "").not.toContain("Clear All Cooldowns");

    // Tab 3: Setup Wizard
    (root.querySelector('[data-testid="zero-tab-wizard"]') as HTMLButtonElement).click();
    const wizardTab = root.querySelector('[data-testid="zero-wizard-tab"]') as HTMLElement;
    expect(wizardTab).not.toBeNull();
    expect(wizardTab.textContent ?? "").toContain("OpenRouter Free");
    expect(wizardTab.textContent ?? "").toContain("Connected (1/2)");
    expect(wizardTab.textContent ?? "").toContain("Google AI Studio");
    expect(wizardTab.textContent ?? "").toContain("Not Connected");
    expect(wizardTab.textContent ?? "").toContain("No Card");
    expect(wizardTab.textContent ?? "").toContain("Env: OPENROUTER_API_KEY");
    expect(wizardTab.textContent ?? "").not.toContain("ZenMux");
    expect(wizardTab.textContent ?? "").not.toContain("Paid Router");

    // Filter: Connected vs Not Connected
    (root.querySelector('[data-testid="zero-wizard-filter-connected"]') as HTMLButtonElement).click();
    expect(wizardTab.textContent ?? "").toContain("OpenRouter Free");
    expect(wizardTab.textContent ?? "").not.toContain("Google AI Studio");

    (root.querySelector('[data-testid="zero-wizard-filter-not_connected"]') as HTMLButtonElement).click();
    expect(wizardTab.textContent ?? "").toContain("Google AI Studio");
    expect(wizardTab.textContent ?? "").not.toContain("OpenRouter Free");

    // Action buttons: Connect in OpenCode + Copy Setup
    const googleCard = wizardTab.querySelector('[data-testid="zero-provider-card-google-ai-studio"]') as HTMLElement;
    clickButtonByText(googleCard, "Connect in OpenCode");
    expect(host.commandRuns).toEqual(["provider.connect"]);
    clickButtonByText(googleCard, "Copy Setup");
    await flushMicrotasks();
    expect(host.copiedTexts[0]).toContain("opencode auth login");
    expect(host.copiedTexts[0]).toContain("GEMINI_API_KEY");
    expect(host.toasts.some((t) => t.title === "Setup Copied")).toBe(true);

    // Pure helper fallback checks: connectProviderInHost -> settings("providers") and local snippet
    const fallbackSettings: string[] = [];
    expect(
      connectProviderInHost({ run: () => false }, { settings: (tab) => { fallbackSettings.push(tab ?? ""); } }),
    ).toEqual({ ok: true, via: "settings" });
    expect(fallbackSettings).toEqual(["providers"]);
    const ollamaSnippet = buildProviderSetupSnippet({
      id: "ollama",
      name: "Ollama",
      category: "unbilled",
      status: "active",
      zeroEligible: true,
      billableRisk: false,
      aliases: [],
      caveats: [],
      notes: "Local runtime",
      opencodeProviderId: "ollama",
      authMethod: "local",
    });
    expect(ollamaSnippet).toContain("@opencode/ai/providers/openai-compatible");
    expect(ollamaSnippet).toContain("http://127.0.0.1:11434/v1");
    expect((await copyProviderSetupSnippet(undefined, SAMPLE_PROVIDERS[0]!)).ok).toBe(false);

    (root.querySelector('[data-testid="zero-wizard-filter-sandboxes"]') as HTMLButtonElement).click();
    expect(wizardTab.textContent ?? "").toContain("Google AI Studio");
    expect(wizardTab.textContent ?? "").not.toContain("OpenRouter Free");

    (root.querySelector('[data-testid="zero-wizard-filter-all"]') as HTMLButtonElement).click();
    expect(wizardTab.textContent ?? "").toContain("OpenRouter Free");
    expect(wizardTab.textContent ?? "").toContain("ZenMux");
    expect(wizardTab.textContent ?? "").toContain("Paid Router");

    (root.querySelector('[data-testid="zero-wizard-filter-traps"]') as HTMLButtonElement).click();
    expect(wizardTab.textContent ?? "").toContain("ZenMux");
    expect(wizardTab.textContent ?? "").toContain("Trap: broken");

    clickButtonByText(wizardTab, "Signup / Docs");
    expect(host.openedUrls).toEqual(["https://example.com/zenmux"]);

    host.listeners.get("failoverTriggered")?.({ data: { event: SAMPLE_FAILOVER } });
    expect(host.toasts.some((t) => t.title === "Zero 429 Failover")).toBe(true);

    dispose();
    if (typeof cleanup === "function") cleanup();
  });

  test("ComposerPill, /zero Command Dialog (with v2.5.1 switch fallback), and SettingsPage wire all controls", async () => {
    const { plugin, tokens } = loadGuiPlugin();
    const host = createInteractiveHost({ composerSetModelResult: "absent" });
    const cleanup = plugin.setup(host.ctx);
    await flushMicrotasks();

    const pillDef = host.contributions.get(tokens.ComposerPill) as {
      readonly show: (i: Record<string, unknown>) => {
        readonly label: string;
        readonly tone?: string;
        readonly rows?: ReadonlyArray<{ readonly id: string; readonly run?: () => void }>;
      };
    };
    const pillView = pillDef.show({ screen: host.screen, session: host.session });
    expect(pillView.label).toContain("$0 Free");
    expect(pillView.label).toContain("131K");
    expect(pillView.label).toContain("1 cd");
    expect(pillView.tone).toBe("warning");
    pillView.rows?.find((r) => r.id === "toggle-policy")?.run?.();
    await flushMicrotasks();
    expect(host.policyPatches[0]).toEqual({ enabled: false });
    pillView.rows?.find((r) => r.id === "open-settings")?.run?.();
    expect(host.settingsOpened).toEqual(["zero"]);
    pillView.rows?.find((r) => r.id === "open-panel")?.run?.();
    expect(host.layoutOpenCalls[0]).toEqual({ key: "@agyis-labs/opencode-zero:workspace", session: host.session, options: { tab: "open" } });

    const commands = (host.contributionLists.get(tokens.Command) ?? []) as Array<{ readonly id: string; readonly bind?: string; readonly slash?: { readonly name: string }; readonly run: () => void }>;
    const cmd = commands.find((c) => c.id === "zero")!;
    expect(cmd.bind).toBe("mod+shift+z");
    expect(cmd.slash?.name).toBe("zero");
    cmd.run();
    await flushMicrotasks();

    let closedByButton = 0;
    const dialogMount = mountInDom(() =>
      host.dialogRenderers[0]?.({ close: () => { closedByButton += 1; } }),
    );
    expect(dialogMount.root.querySelector('[data-testid="zero-command-dialog"]')).not.toBeNull();
    const dialogSearch = dialogMount.root.querySelector('[data-testid="zero-dialog-search"]') as HTMLInputElement;
    dialogSearch.value = "no-such-model-xyz";
    dialogSearch.dispatchEvent(new window.Event("input", { bubbles: true, composed: true }));
    expect(dialogMount.root.querySelector('[data-testid="zero-dialog-model-list"]')).toBeNull();
    dialogSearch.value = "";
    dialogSearch.dispatchEvent(new window.Event("input", { bubbles: true, composed: true }));
    clickButtonByText(dialogMount.root, "Settings");
    expect(closedByButton).toBe(1);
    expect(host.settingsOpened).toEqual(["zero", "zero"]);
    clickButtonByText(dialogMount.root, "Use");
    await flushMicrotasks();
    expect(host.sessionSwitchCalls[0]).toEqual({
      sessionID: "sess-active",
      model: { id: "gemini-2.5-flash-sandbox", providerID: "google-ai-studio" },
    });
    expect(closedByButton).toBe(2);
    dialogMount.dispose();

    const settingsDef = host.contributions.get(tokens.SettingsPage) as { readonly id: string; readonly entries: ReadonlyArray<{ readonly id: string }>; readonly render: (i: Record<string, unknown>) => unknown };
    expect(settingsDef.id).toBe("zero");
    expect(settingsDef.entries.length).toBeGreaterThanOrEqual(12);

    const settingsMount = mountInDom(() => settingsDef.render({}));
    const expectedSwitches: ReadonlyArray<readonly [string, keyof ZeroPolicy]> = [
      ["Enable Zero-Bill Policy", "enabled"], ["Strict $0 (Hide Billable Models)", "hideBillable"],
      ["Tools Required", "requireTools"], ["Include Free Sandboxes", "includeFreeSandboxes"],
      ["Include Plan-Included", "includePlanIncluded"], ["Include Unbilled / Local", "includeUnbilled"],
      ["Include Free Promotions", "includeFreePromos"], ["Hide Broken Traps", "hideBrokenTraps"],
      ["Hide Discontinued Traps", "hideDiscontinued"], ["Hide Privacy & Policy Caveats", "hidePrivacyCaveats"],
      ["Auto-Failover on HTTP 429", "autoFailoverOn429"], ["Offline Mode", "offlineMode"],
    ];

    for (const [label, key] of expectedSwitches) {
      const input = settingsMount.root.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
      expect(input).not.toBeNull();
      const beforeCount = host.policyPatches.length;
      input.checked = !input.checked;
      input.dispatchEvent(new window.Event("change", { bubbles: true }));
      await flushMicrotasks();
      expect(host.policyPatches.length).toBe(beforeCount + 1);
      expect(key in (host.policyPatches[beforeCount] ?? {})).toBe(true);
    }

    const ceilingSelect = settingsMount.root.querySelector('select[aria-label="Ultra-Cheap Price Ceiling"]') as HTMLSelectElement;
    ceilingSelect.value = "0.25"; ceilingSelect.dispatchEvent(new window.Event("change", { bubbles: true }));
    await flushMicrotasks();
    expect(host.policyPatches[host.policyPatches.length - 1]).toEqual({ priceCeiling: "0.25" });

    clickButtonByText(settingsMount.root, "Sync Registry Now");
    await flushMicrotasks();
    expect(host.syncCalls).toEqual([{ force: true }]);
    settingsMount.dispose();
    if (typeof cleanup === "function") cleanup();
  });

  test("surfaces RPC failure alerts gracefully without crashing mounted UI", async () => {
    const { plugin, tokens } = loadGuiPlugin();
    const host = createInteractiveHost({ failSync: true });
    const cleanup = plugin.setup(host.ctx);
    await flushMicrotasks();

    const settingsDef = host.contributions.get(tokens.SettingsPage) as { readonly render: (i: Record<string, unknown>) => unknown };
    const { root, dispose } = mountInDom(() => settingsDef.render({}));
    clickButtonByText(root, "Sync Registry Now");
    await flushMicrotasks();
    expect(root.querySelector('[role="alert"]')?.textContent ?? "").toContain("Registry sync failed: network unavailable");
    dispose();
    if (typeof cleanup === "function") cleanup();
  });

  test("TitlebarItem on New Session, MenuItem session.panel, Command zero.panel, and location RPC options", async () => {
    const { plugin, tokens } = loadGuiPlugin();
    const host = createInteractiveHost({ noSession: true, location: { directory: "/repo/app" } });
    const cleanup = plugin.setup(host.ctx);
    await flushMicrotasks();

    const titlebarGetter = host.contributions.get(tokens.TitlebarItem) as () => { readonly id: string; readonly label: string; readonly icon?: string; readonly pressed?: boolean; readonly run?: () => void };
    const tbView = titlebarGetter();
    expect(tbView).toMatchObject({ id: "zero-status", icon: "models", pressed: true });
    expect(tbView.label).toContain("$0 · 3/3");
    tbView.run?.();
    expect(host.dialogRenderers.length).toBe(1);
    expect(Array.from(host.contributions.keys()).some((k) => (k as { readonly id?: string }).id === "slot")).toBe(false);

    const commands = (host.contributionLists.get(tokens.Command) ?? []) as Array<{ readonly id: string; readonly slash?: { readonly name: string }; readonly run: () => void }>;
    const panelCmd = commands.find((c) => c.id === "zero.panel")!;
    expect(panelCmd.slash?.name).toBe("zero-panel");
    panelCmd.run();
    expect(host.dialogRenderers.length).toBe(2);

    host.setCurrentSession(host.session);

    const menuGetter = host.contributions.get(tokens.MenuItem) as () => { readonly menu: string; readonly id: string; readonly keybind?: string; readonly opened?: boolean; readonly run: () => void };
    expect(menuGetter()).toMatchObject({ menu: "session.panel", id: "zero-panel", keybind: "zero.panel" });
    expect("opened" in menuGetter()).toBe(false);
    host.setPanelOpenState(true);
    expect(menuGetter().opened).toBe(true);

    menuGetter().run(); panelCmd.run();
    expect(host.layoutOpenCalls).toEqual([
      { key: "@agyis-labs/opencode-zero:workspace", session: host.session, options: { tab: "open" } },
      { key: "@agyis-labs/opencode-zero:workspace", session: host.session, options: { tab: "open" } },
    ]);
    if (typeof cleanup === "function") cleanup();
  });

  test("stale ctx.client / server restart re-subscribes listeners, passes session location, and avoids ComposerPill refresh loops", async () => {
    const { plugin, tokens } = loadGuiPlugin();
    const staleState = makeState({ policy: { ...DEFAULT_ZERO_POLICY, enabled: false }, totalModels: 2616, visibleModels: 2616, activeCooldowns: [] });
    const host = createInteractiveHost({ state: staleState, location: { directory: "/repo/zero" } });
    const cleanup = plugin.setup(host.ctx);
    await flushMicrotasks();

    expect(host.rpcCallOptions.some((o) => (o?.location as { readonly directory?: string } | undefined)?.directory === "/repo/zero")).toBe(true);
    const titlebarGetter = host.contributions.get(tokens.TitlebarItem) as () => { readonly label: string };
    expect(titlebarGetter().label).toBe("Zero Off · 2616/2616");

    const restartedState = makeState({ policy: { ...DEFAULT_ZERO_POLICY, enabled: true }, totalModels: 42, visibleModels: 18, activeCooldowns: [] });
    const nextClient = host.makeMockClient(restartedState);
    host.setServerConnected(false);
    host.setActiveClient(nextClient);
    host.setServerConnected(true);
    await flushMicrotasks();

    expect(host.initialClient.listeners.size).toBe(0);
    expect(nextClient.listeners.size).toBe(2);
    expect(nextClient.getStateCount()).toBe(1);
    expect(titlebarGetter().label).toBe("$0 · 18/42");

    nextClient.listeners.get("stateChanged")?.({ data: { state: makeState({ totalModels: 50, visibleModels: 20, activeCooldowns: [] }) } });
    await flushMicrotasks();
    expect(titlebarGetter().label).toBe("$0 · 20/50");
    nextClient.listeners.get("failoverTriggered")?.({ data: { event: SAMPLE_FAILOVER } });
    expect(host.toasts.some((t) => t.title === "Zero 429 Failover")).toBe(true);

    const zeroClient = host.makeMockClient(makeState({ totalModels: 0, visibleModels: 0, activeCooldowns: [] }));
    host.setActiveClient(zeroClient);
    await flushMicrotasks();
    const pillDef = host.contributions.get(tokens.ComposerPill) as { readonly show: (i: Record<string, unknown>) => { readonly label: string } };
    pillDef.show({ screen: host.screen, session: host.session });
    await flushMicrotasks();
    expect(zeroClient.getStateCount()).toBeLessThanOrEqual(2);
    if (typeof cleanup === "function") cleanup();

    const emptyServersHost = createInteractiveHost({ emptyServers: true });
    const cleanupEmpty = plugin.setup(emptyServersHost.ctx);
    await flushMicrotasks();
    expect(emptyServersHost.initialClient.getStateCount()).toBe(1);
    if (typeof cleanupEmpty === "function") cleanupEmpty();
  });
});
