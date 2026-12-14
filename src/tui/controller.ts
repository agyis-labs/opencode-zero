import { createSignal, type Accessor } from "solid-js";
import type { Plugin } from "@opencode/plugin/tui";

export type TuiContext = Plugin.Context;

export interface PickerOption<Value> {
  readonly title: string;
  readonly value: Value;
  readonly description?: string;
  readonly footer?: string;
  readonly category?: string;
  readonly disabled?: boolean;
}
import { ZeroRpc } from "../rpc/contract.ts";
import { exploreCatalog, type ExplorerResult } from "../shared/explorer.ts";
import {
  DEFAULT_ZERO_POLICY,
  type CatalogEntry,
  type ExplorerFacetTag,
  type GroupByAxis,
  type ModelTier,
  type PriceCeiling,
  type ProviderMeta,
  type SortAxis,
  type ZeroPolicy,
  type ZeroState,
} from "../shared/types.ts";

export const ZERO_PANEL_NAME = "zero";
export const ZERO_ROUTE_NAME = "zero";
export const ZERO_SETUP_ROUTE_NAME = "zero-setup";

export const INITIAL_STATE: ZeroState = {
  policy: DEFAULT_ZERO_POLICY,
  registryVersion: "0.0.0",
  registrySource: "embedded",
  registryUpdatedAt: "",
  totalModels: 0,
  visibleModels: 0,
  activeCooldowns: [],
  recentFailovers: [],
};

export const GROUP_BY_OPTIONS: readonly GroupByAxis[] = [
  "family",
  "exact_model",
  "provider",
  "flat",
];

export const SORT_BY_OPTIONS: readonly SortAxis[] = [
  "context_desc",
  "context_asc",
  "price_asc",
  "pool_size_desc",
  "release_desc",
  "name_asc",
  "model_id_asc",
];

export const PRICE_CEILING_OPTIONS: readonly PriceCeiling[] = [
  "off",
  "0.10",
  "0.25",
  "0.50",
];

export const FACET_TOGGLE_OPTIONS: readonly ExplorerFacetTag[] = [
  "tools",
  "vision",
  "reasoning",
  "context_256k",
  "context_1m",
  "zero_only",
  "include_sandboxes",
  "include_caveats",
  "max_0_10",
];

export type BooleanPolicyKey =
  | "enabled"
  | "hideBillable"
  | "includeFreePromos"
  | "includeFreeSandboxes"
  | "includePlanIncluded"
  | "includeUnbilled"
  | "requireTools"
  | "hideBrokenTraps"
  | "hideDiscontinued"
  | "hidePrivacyCaveats"
  | "offlineMode"
  | "autoFailoverOn429";

export function formatContextLimit(tokens: number): string {
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return Number.isInteger(millions) ? `${millions}M` : `${millions.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}K`;
  }
  return `${tokens}`;
}

export function formatTierLabel(tier: ModelTier, isFreePromotion: boolean): string {
  if (isFreePromotion || tier === "promo_free") {
    return "PROMO $0";
  }
  switch (tier) {
    case "free":
      return "$0";
    case "plan_included":
      return "PLAN";
    case "unbilled":
      return "UNBILLED";
    case "low_cost":
      return "LOW";
    case "paid":
      return "PAID";
    case "broken":
      return "BROKEN";
  }
}

export function formatStatusPill(state: ZeroState, syncing: boolean): string {
  let mode: string;
  if (!state.policy.enabled) {
    mode = "OFF";
  } else if (state.policy.priceCeiling !== "off") {
    mode = `≤$${state.policy.priceCeiling}`;
  } else {
    mode = "$0";
  }

  const cooldownSuffix =
    state.activeCooldowns.length > 0 ? ` · ${state.activeCooldowns.length} cd` : "";
  const syncSuffix = syncing
    ? " · syncing"
    : state.policy.offlineMode
      ? " · offline"
      : "";

  return `[Zero ${mode} · ${state.visibleModels}/${state.totalModels}${cooldownSuffix}${syncSuffix}]`;
}

export function formatModelPickerOption(
  entry: CatalogEntry,
  isDefault: boolean,
): PickerOption<CatalogEntry> {
  const tierLabel = formatTierLabel(entry.tier, entry.isFreePromotion);
  const costLabel =
    entry.effectiveCostPerMillion > 0
      ? `$${entry.effectiveCostPerMillion.toFixed(2)}/M`
      : "$0";
  const caveatLabel =
    entry.caveats.length > 0 ? ` · caveats: ${entry.caveats.join(", ")}` : "";
  const cooldownLabel = entry.inCooldown ? " · [cooldown]" : "";
  const footerParts = [tierLabel, `${formatContextLimit(entry.contextLimit)} ctx`];
  if (entry.inCooldown) {
    footerParts.push("COOLDOWN");
  }
  if (entry.caveats.length > 0) {
    footerParts.push(`${entry.caveats.length} caveat${entry.caveats.length === 1 ? "" : "s"}`);
  }

  return {
    title: isDefault ? `${entry.name} ★` : entry.name,
    value: entry,
    category: `${entry.familyID} · ${tierLabel}`,
    description: `${entry.providerID}/${entry.modelID} · ${formatContextLimit(entry.contextLimit)} ctx · ${costLabel}${caveatLabel}${cooldownLabel}`,
    footer: footerParts.join(" · "),
  };
}

export function cycleOption<T>(options: readonly T[], current: T): T {
  const index = options.indexOf(current);
  const nextIndex = index >= 0 ? (index + 1) % options.length : 0;
  return options[nextIndex] ?? current;
}

export function resolveActiveSessionId(
  ctx: TuiContext,
  explicitSessionID?: string,
): string | undefined {
  if (explicitSessionID !== undefined && explicitSessionID.length > 0) {
    return explicitSessionID;
  }
  const panelSession = ctx.ui.panel?.current?.()?.sessionID;
  if (panelSession !== undefined && panelSession.length > 0) {
    return panelSession;
  }
  const route = ctx.ui.router?.current?.();
  if (route !== undefined && route.type === "session" && route.sessionID.length > 0) {
    return route.sessionID;
  }
  const activeTab = ctx.ui.tabs?.list?.().find((tab) => tab.active);
  if (activeTab !== undefined && activeTab.sessionID.length > 0) {
    return activeTab.sessionID;
  }
  return undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface ZeroTuiController {
  readonly state: Accessor<ZeroState>;
  readonly catalogEntries: Accessor<readonly CatalogEntry[]>;
  readonly providers: Accessor<readonly ProviderMeta[]>;
  readonly groupBy: Accessor<GroupByAxis>;
  readonly sortBy: Accessor<SortAxis>;
  readonly search: Accessor<string>;
  readonly activeFacets: Accessor<readonly ExplorerFacetTag[]>;
  readonly includeHidden: Accessor<boolean>;
  readonly syncing: Accessor<boolean>;
  readonly lastError: Accessor<string | undefined>;
  readonly explorer: Accessor<ExplorerResult>;
  readonly refreshState: () => Promise<void>;
  readonly refreshCatalog: () => Promise<void>;
  readonly refreshProviders: () => Promise<void>;
  readonly refreshAll: () => Promise<void>;
  readonly applyStateFromEvent: (next: ZeroState) => void;
  readonly togglePolicyFlag: (key: BooleanPolicyKey) => Promise<void>;
  readonly cyclePriceCeiling: () => Promise<void>;
  readonly setGroupBy: (axis: GroupByAxis) => void;
  readonly cycleGroupBy: () => void;
  readonly setSortBy: (axis: SortAxis) => void;
  readonly cycleSortBy: () => void;
  readonly setSearch: (query: string) => void;
  readonly toggleFacet: (tag: ExplorerFacetTag) => void;
  readonly toggleIncludeHidden: () => void;
  readonly clearCooldown: (target?: {
    readonly key?: string;
    readonly all?: boolean;
  }) => Promise<void>;
  readonly syncRegistry: (force?: boolean) => Promise<void>;
  readonly switchCurrentSession: (
    entry: CatalogEntry,
    explicitSessionID?: string,
  ) => Promise<boolean>;
  readonly setDefaultModel: (
    entry: CatalogEntry,
    explicitSessionID?: string,
  ) => Promise<boolean>;
  readonly startNewChatWithModel: (entry: CatalogEntry) => Promise<string | undefined>;
  readonly openExplorerMatrix: () => void;
  readonly openSetupWizard: () => void;
  readonly openProviderConnect: () => void;
  readonly navigateBack: () => void;
  readonly bindBackKeymap: (onBack?: () => void) => void;
  readonly bindSetupKeymap: (onBack?: () => void) => void;
}

export function createZeroTuiController(ctx: TuiContext): ZeroTuiController {
  const [state, setState] = createSignal<ZeroState>(INITIAL_STATE);
  const [catalogEntries, setCatalogEntries] = createSignal<readonly CatalogEntry[]>([]);
  const [providers, setProviders] = createSignal<readonly ProviderMeta[]>([]);
  const [groupBy, setGroupBy] = createSignal<GroupByAxis>(DEFAULT_ZERO_POLICY.groupBy);
  const [sortBy, setSortBy] = createSignal<SortAxis>(DEFAULT_ZERO_POLICY.sortBy);
  const [search, setSearch] = createSignal<string>("");
  const [activeFacets, setActiveFacets] = createSignal<readonly ExplorerFacetTag[]>([]);
  const [includeHidden, setIncludeHidden] = createSignal<boolean>(false);
  const [syncing, setSyncing] = createSignal<boolean>(false);
  const [lastError, setLastError] = createSignal<string | undefined>(undefined);

  const explorer = (): ExplorerResult =>
    exploreCatalog(catalogEntries(), {
      groupBy: groupBy(),
      sortBy: sortBy(),
      search: search(),
      facetTags: activeFacets(),
      includeHidden: includeHidden(),
      providers: providers(),
    });

  const applyPolicyAxes = (policy: ZeroPolicy): void => {
    setGroupBy(policy.groupBy);
    setSortBy(policy.sortBy);
  };

  const refreshState = async (): Promise<void> => {
    try {
      const rpc = ctx.client.rpc(ZeroRpc);
      const next = await rpc.getState({});
      setState(next);
      applyPolicyAxes(next.policy);
      setLastError(undefined);
    } catch (error) {
      setLastError(errorMessage(error));
    }
  };

  const refreshCatalog = async (): Promise<void> => {
    try {
      const rpc = ctx.client.rpc(ZeroRpc);
      if (typeof rpc.listCatalog !== "function") {
        return;
      }
      const res = await rpc.listCatalog({
        includeHidden: true,
        groupBy: "flat",
        sortBy: sortBy(),
      });
      const flat: CatalogEntry[] = [];
      for (const group of res.groups) {
        flat.push(...group.entries);
      }
      setCatalogEntries(flat);
      setLastError(undefined);
    } catch (error) {
      setLastError(errorMessage(error));
    }
  };

  const refreshProviders = async (): Promise<void> => {
    try {
      const rpc = ctx.client.rpc(ZeroRpc);
      if (typeof rpc.listProviders !== "function") {
        return;
      }
      const res = await rpc.listProviders({});
      setProviders(res.providers);
      setLastError(undefined);
    } catch (error) {
      setLastError(errorMessage(error));
    }
  };

  const refreshAll = async (): Promise<void> => {
    await Promise.all([refreshState(), refreshCatalog(), refreshProviders()]);
  };

  const applyStateFromEvent = (next: ZeroState): void => {
    setState(next);
    applyPolicyAxes(next.policy);
    void refreshCatalog();
  };

  const togglePolicyFlag = async (key: BooleanPolicyKey): Promise<void> => {
    try {
      const currentValue = state().policy[key];
      const next = await ctx.client.rpc(ZeroRpc).setPolicy({
        [key]: !currentValue,
      });
      setState(next);
      applyPolicyAxes(next.policy);
      setLastError(undefined);
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message:
          key === "enabled"
            ? next.policy.enabled
              ? `$0 filter enabled (${next.visibleModels} visible)`
              : "Zero filter disabled"
            : `${key}: ${next.policy[key] ? "ON" : "OFF"}`,
        variant: "info",
      });
      await refreshCatalog();
    } catch (error) {
      const detail = errorMessage(error);
      setLastError(detail);
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message: `Failed to update ${key}: ${detail}`,
        variant: "error",
      });
    }
  };

  const cyclePriceCeiling = async (): Promise<void> => {
    try {
      const nextCeiling = cycleOption(PRICE_CEILING_OPTIONS, state().policy.priceCeiling);
      const next = await ctx.client.rpc(ZeroRpc).setPolicy({
        priceCeiling: nextCeiling,
      });
      setState(next);
      setLastError(undefined);
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message: `Price ceiling: ${nextCeiling === "off" ? "$0 only" : `≤$${nextCeiling}/M`}`,
        variant: "info",
      });
      await refreshCatalog();
    } catch (error) {
      const detail = errorMessage(error);
      setLastError(detail);
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message: `Failed to change ceiling: ${detail}`,
        variant: "error",
      });
    }
  };

  const cycleGroupBy = (): void => {
    setGroupBy((prev) => cycleOption(GROUP_BY_OPTIONS, prev));
  };

  const cycleSortBy = (): void => {
    setSortBy((prev) => cycleOption(SORT_BY_OPTIONS, prev));
  };

  const toggleFacet = (tag: ExplorerFacetTag): void => {
    setActiveFacets((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  };

  const toggleIncludeHidden = (): void => {
    setIncludeHidden((prev) => !prev);
  };

  const clearCooldown = async (target?: {
    readonly key?: string;
    readonly all?: boolean;
  }): Promise<void> => {
    try {
      const input =
        target?.key !== undefined
          ? { key: target.key }
          : { all: target?.all ?? true };
      const res = await ctx.client.rpc(ZeroRpc).clearCooldown(input);
      setState((prev) => ({
        ...prev,
        activeCooldowns: res.remainingCooldowns,
      }));
      setLastError(undefined);
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message: `Cleared ${res.clearedCount} cooldown${res.clearedCount === 1 ? "" : "s"}`,
        variant: "success",
      });
      await refreshCatalog();
    } catch (error) {
      const detail = errorMessage(error);
      setLastError(detail);
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message: `Failed to clear cooldown: ${detail}`,
        variant: "error",
      });
    }
  };

  const syncRegistry = async (force = false): Promise<void> => {
    setSyncing(true);
    try {
      const res = await ctx.client.rpc(ZeroRpc).syncRegistry({ force });
      setLastError(undefined);
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message: res.updated
          ? `Registry updated to v${res.schemaVersion} (${res.providerCount} providers)`
          : `Registry up to date (${res.source} v${res.schemaVersion})`,
        variant: "success",
      });
      await refreshAll();
    } catch (error) {
      const detail = errorMessage(error);
      setLastError(detail);
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message: `Registry sync failed: ${detail}`,
        variant: "error",
      });
    } finally {
      setSyncing(false);
    }
  };

  const switchCurrentSession = async (
    entry: CatalogEntry,
    explicitSessionID?: string,
  ): Promise<boolean> => {
    const sessionID = resolveActiveSessionId(ctx, explicitSessionID);
    if (sessionID === undefined) {
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message: "No active session to switch; use Start New Chat or Set Default.",
        variant: "warning",
      });
      return false;
    }
    try {
      const variant = entry.variants[0];
      await ctx.client.session.switchModel({
        sessionID,
        model: {
          id: entry.modelID,
          providerID: entry.providerID,
          ...(variant !== undefined ? { variant } : {}),
        },
      });
      setLastError(undefined);
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message: `Switched session to ${entry.providerID}/${entry.modelID}`,
        variant: "success",
      });
      return true;
    } catch (error) {
      const detail = errorMessage(error);
      setLastError(detail);
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message: `Failed to switch session model: ${detail}`,
        variant: "error",
      });
      return false;
    }
  };

  const setDefaultModel = async (
    entry: CatalogEntry,
    explicitSessionID?: string,
  ): Promise<boolean> => {
    try {
      const variant = entry.variants[0];
      const sessionID = resolveActiveSessionId(ctx, explicitSessionID);
      const res = await ctx.client.rpc(ZeroRpc).setDefaultModel({
        providerID: entry.providerID,
        modelID: entry.modelID,
        ...(variant !== undefined ? { variant } : {}),
        ...(sessionID !== undefined ? { sessionID } : {}),
      });
      setState((prev) => ({
        ...prev,
        defaultModel: {
          providerID: res.providerID,
          modelID: res.modelID,
          ...(res.variant !== undefined ? { variant: res.variant } : {}),
        },
      }));
      setLastError(undefined);
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message: `Default model set to ${res.providerID}/${res.modelID}`,
        variant: "success",
      });
      return true;
    } catch (error) {
      const detail = errorMessage(error);
      setLastError(detail);
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message: `Failed to set default model: ${detail}`,
        variant: "error",
      });
      return false;
    }
  };

  const startNewChatWithModel = async (
    entry: CatalogEntry,
  ): Promise<string | undefined> => {
    try {
      const variant = entry.variants[0];
      const created = await ctx.client.session.create({
        model: {
          id: entry.modelID,
          providerID: entry.providerID,
          ...(variant !== undefined ? { variant } : {}),
        },
      });
      setLastError(undefined);
      if (created?.id !== undefined && created.id.length > 0) {
        ctx.ui.router.navigate({ type: "session", sessionID: created.id });
      }
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message: `Started new chat with ${entry.providerID}/${entry.modelID}`,
        variant: "success",
      });
      return created?.id;
    } catch (error) {
      const detail = errorMessage(error);
      setLastError(detail);
      ctx.ui.toast.show({
        title: "OpenCode Zero",
        message: `Failed to start new chat: ${detail}`,
        variant: "error",
      });
      return undefined;
    }
  };

  type TuiRoute = ReturnType<TuiContext["ui"]["router"]["current"]>;
  type TuiDestination = Parameters<TuiContext["ui"]["router"]["navigate"]>[0];

  let previousRoute: TuiDestination | undefined;

  const isZeroPluginRoute = (route: TuiRoute | undefined): boolean =>
    route !== undefined &&
    route.type === "plugin" &&
    (route.name === ZERO_ROUTE_NAME || route.name === ZERO_SETUP_ROUTE_NAME);

  const snapshotDestination = (route: TuiRoute): TuiDestination => {
    if (route.type === "home") {
      return { type: "home" };
    }
    if (route.type === "session") {
      return { type: "session", sessionID: route.sessionID };
    }
    return {
      type: "plugin",
      id: route.id,
      name: route.name,
      ...(route.data !== undefined ? { data: { ...route.data } } : {}),
    };
  };

  const rememberPreviousRoute = (): void => {
    const current = ctx.ui.router?.current?.();
    if (current !== undefined && !isZeroPluginRoute(current)) {
      previousRoute = snapshotDestination(current);
    }
  };

  const navigateBack = (): void => {
    const target: TuiDestination = previousRoute ?? { type: "home" };
    previousRoute = undefined;
    ctx.ui.router?.navigate?.(target);
  };

  const openProviderConnect = (): void => {
    if (typeof ctx.keymap?.dispatch === "function") {
      const hasCommandsApi = typeof ctx.keymap.commands === "function";
      const known =
        !hasCommandsApi ||
        ctx.keymap.commands().some((cmd) => cmd.id === "provider.connect");
      if (known) {
        try {
          const result: unknown = ctx.keymap.dispatch("provider.connect");
          if (result !== false) {
            return;
          }
        } catch (error) {
          setLastError(errorMessage(error));
        }
      }
    }
    ctx.ui.toast.show({
      title: "Connect $0 Provider",
      message: "Run /connect or opencode auth login",
      variant: "info",
    });
  };

  const bindBackKeymap = (onBack: () => void = navigateBack): void => {
    if (typeof ctx.keymap?.layer !== "function") {
      return;
    }
    ctx.keymap.layer(() => ({
      mode: "base",
      priority: 10,
      commands: [
        {
          title: "Back",
          bind: "escape",
          run: () => {
            onBack();
          },
        },
      ],
    }));
  };

  const bindSetupKeymap = (onBack: () => void = navigateBack): void => {
    if (typeof ctx.keymap?.layer !== "function") {
      return;
    }
    ctx.keymap.layer(() => ({
      mode: "base",
      priority: 10,
      commands: [
        {
          title: "Back",
          bind: "escape",
          run: () => {
            onBack();
          },
        },
        {
          title: "Connect Provider",
          bind: "c",
          run: () => {
            openProviderConnect();
          },
        },
      ],
    }));
  };

  const openExplorerMatrix = (): void => {
    void refreshAll();
    const opened = ctx.ui.panel.open(ZERO_PANEL_NAME);
    if (!opened) {
      rememberPreviousRoute();
      ctx.ui.router.navigate({ type: "plugin", name: ZERO_ROUTE_NAME });
    }
  };

  const openSetupWizard = (): void => {
    void refreshAll();
    rememberPreviousRoute();
    ctx.ui.router.navigate({ type: "plugin", name: ZERO_SETUP_ROUTE_NAME });
  };

  return {
    state,
    catalogEntries,
    providers,
    groupBy,
    sortBy,
    search,
    activeFacets,
    includeHidden,
    syncing,
    lastError,
    explorer,
    refreshState,
    refreshCatalog,
    refreshProviders,
    refreshAll,
    applyStateFromEvent,
    togglePolicyFlag,
    cyclePriceCeiling,
    setGroupBy,
    cycleGroupBy,
    setSortBy,
    cycleSortBy,
    setSearch,
    toggleFacet,
    toggleIncludeHidden,
    clearCooldown,
    syncRegistry,
    switchCurrentSession,
    setDefaultModel,
    startNewChatWithModel,
    openExplorerMatrix,
    openSetupWizard,
    openProviderConnect,
    navigateBack,
    bindBackKeymap,
    bindSetupKeymap,
  };
}
