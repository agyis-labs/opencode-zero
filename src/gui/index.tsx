import { createEffect, createRoot, createSignal, onCleanup, untrack } from "solid-js";
import {
  Command,
  ComposerPill,
  MenuItem,
  Panel,
  Plugin,
  SettingsPage,
  TitlebarItem,
  type ComposerPillProps,
  type ComposerPillView,
  type PanelProps,
  type PanelTab,
  type SessionRef,
} from "@opencode/plugin/gui";
import { ZeroRpc, type ZeroPolicyPatch } from "../rpc/contract.ts";
import type {
  CatalogEntry,
  ExplorerFacets,
  GroupByAxis,
  ProviderMeta,
  SortAxis,
  ZeroDefaultModel,
  ZeroState,
} from "../shared/types.ts";
import { ZeroCommandDialog } from "./components/ZeroCommandDialog.tsx";
import { ZeroSettingsPage, ZERO_SETTINGS_ENTRIES } from "./components/ZeroSettingsPage.tsx";
import { ZeroSidePanel } from "./components/ZeroSidePanel.tsx";
import {
  connectProviderInHost,
  copyProviderSetupSnippet,
  openExternalDocsUrl,
  setDefaultModelForNewChats,
  startChatWithModel,
  switchActiveModel,
  type AdaptiveScreenLike,
  type AdaptiveSessionClientLike,
} from "./model-actions.ts";
import {
  buildComposerPillView,
  buildTitlebarItemView,
  DEFAULT_EXPLORER_FACETS,
  INITIAL_ZERO_STATE,
  toggleExplorerFacet,
  type SidePanelTabId,
} from "./types.ts";

const STALE_REFRESH_INTERVAL_MS = 15_000;
const REFRESH_THROTTLE_MS = 3_000;

interface ZeroRpcOptions {
  readonly signal: AbortSignal;
  readonly location?: SessionRef["location"];
}

function findMatchingEntry(
  entries: readonly CatalogEntry[],
  model: ZeroDefaultModel | undefined,
): CatalogEntry | undefined {
  if (model === undefined) {
    return undefined;
  }
  return entries.find(
    (entry) => entry.providerID === model.providerID && entry.modelID === model.modelID,
  );
}

export default Plugin.define({
  setup(ctx) {
    const [state, setState] = createSignal<ZeroState>(INITIAL_ZERO_STATE);
    const [entries, setEntries] = createSignal<readonly CatalogEntry[]>([]);
    const [providers, setProviders] = createSignal<readonly ProviderMeta[]>([]);
    const [activeTab, setActiveTab] = createSignal<SidePanelTabId>("explorer");
    const [search, setSearch] = createSignal("");
    const [groupBy, setGroupBy] = createSignal<GroupByAxis>(INITIAL_ZERO_STATE.policy.groupBy);
    const [sortBy, setSortBy] = createSignal<SortAxis>(INITIAL_ZERO_STATE.policy.sortBy);
    const [facets, setFacets] = createSignal<ExplorerFacets>(DEFAULT_EXPLORER_FACETS);
    const [busy, setBusy] = createSignal(false);
    const [lastError, setLastError] = createSignal<string | undefined>(undefined);

    const applyServerState = (next: ZeroState): void => {
      const prevPolicy = state().policy;
      setState(next);
      if (next.policy.groupBy !== prevPolicy.groupBy) {
        setGroupBy(next.policy.groupBy);
      }
      if (next.policy.sortBy !== prevPolicy.sortBy) {
        setSortBy(next.policy.sortBy);
      }
    };

    let clientEpoch = 0;
    let lastRefreshAt = 0;
    let lastRefreshAttemptAt = 0;
    let refreshStateInFlight: Promise<void> | undefined;
    let refreshStateInFlightEpoch = -1;

    const getRpc = () => ctx.client.rpc(ZeroRpc);

    const getRpcOptions = (sessionOverride?: SessionRef): ZeroRpcOptions => {
      const session =
        sessionOverride ??
        (typeof ctx.sessions?.current === "function" ? ctx.sessions.current() : undefined);
      const location = session?.location;
      return location !== undefined ? { signal: ctx.signal, location } : { signal: ctx.signal };
    };

    const getSessionClient = (): AdaptiveSessionClientLike | undefined => {
      const client = ctx.client as { readonly session?: AdaptiveSessionClientLike };
      return client.session;
    };

    const getCurrentScreen = (override?: AdaptiveScreenLike): AdaptiveScreenLike | undefined => {
      if (override !== undefined) {
        return override;
      }
      return typeof ctx.screen?.current === "function" ? ctx.screen.current() : undefined;
    };

    const getCurrentSessionID = (override?: string): string | undefined => {
      if (override !== undefined && override.length > 0) {
        return override;
      }
      return typeof ctx.sessions?.current === "function" ? ctx.sessions.current()?.id : undefined;
    };

    const getActiveModel = (screen?: AdaptiveScreenLike): ZeroDefaultModel | undefined => {
      const resolved = getCurrentScreen(screen);
      const composerModel =
        typeof resolved?.composer?.model === "function" ? resolved.composer.model() : undefined;
      if (composerModel !== undefined) {
        return {
          providerID: composerModel.providerID,
          modelID: composerModel.modelID,
          ...(composerModel.variant !== undefined ? { variant: composerModel.variant } : {}),
        };
      }
      return state().defaultModel;
    };

    const reportError = (action: string, error: unknown): void => {
      const detail = error instanceof Error ? error.message : String(error);
      setLastError(`${action}: ${detail}`);
    };

    const refreshCatalog = async (expectedEpoch: number = clientEpoch): Promise<void> => {
      const rpc = getRpc();
      if (typeof rpc.listCatalog !== "function") {
        return;
      }
      try {
        const res = await rpc.listCatalog(
          { includeHidden: true, groupBy: "flat" },
          getRpcOptions(),
        );
        if (!ctx.signal.aborted && expectedEpoch === clientEpoch) {
          const flattened = res.groups.flatMap((group) => group.entries);
          setEntries(flattened);
        }
      } catch (error) {
        if (!ctx.signal.aborted && expectedEpoch === clientEpoch) {
          reportError("Load catalog failed", error);
        }
      }
    };

    const refreshProviders = async (expectedEpoch: number = clientEpoch): Promise<void> => {
      const rpc = getRpc();
      if (typeof rpc.listProviders !== "function") {
        return;
      }
      try {
        const res = await rpc.listProviders({}, getRpcOptions());
        if (!ctx.signal.aborted && expectedEpoch === clientEpoch) {
          setProviders(res.providers);
        }
      } catch (error) {
        if (!ctx.signal.aborted && expectedEpoch === clientEpoch) {
          reportError("Load providers failed", error);
        }
      }
    };

    const refreshState = async (expectedEpoch: number = clientEpoch): Promise<void> => {
      if (refreshStateInFlight !== undefined && refreshStateInFlightEpoch === expectedEpoch) {
        return refreshStateInFlight;
      }
      let run: Promise<void> | undefined;
      run = (async () => {
        lastRefreshAttemptAt = Date.now();
        try {
          const next = await getRpc().getState({}, getRpcOptions());
          if (!ctx.signal.aborted && expectedEpoch === clientEpoch) {
            applyServerState(next);
            setLastError(undefined);
            lastRefreshAt = Date.now();
          }
        } catch (error) {
          if (!ctx.signal.aborted && expectedEpoch === clientEpoch) {
            reportError("Load state failed", error);
          }
        } finally {
          if (refreshStateInFlight === run) {
            refreshStateInFlight = undefined;
            refreshStateInFlightEpoch = -1;
          }
        }
      })();
      refreshStateInFlight = run;
      refreshStateInFlightEpoch = expectedEpoch;
      return run;
    };

    const refreshAll = async (expectedEpoch: number = clientEpoch): Promise<void> => {
      await refreshState(expectedEpoch);
      if (ctx.signal.aborted || expectedEpoch !== clientEpoch) {
        return;
      }
      await Promise.all([refreshCatalog(expectedEpoch), refreshProviders(expectedEpoch)]);
    };

    const maybeRefreshIfStale = (): void => {
      const now = Date.now();
      const currentTotal = untrack(() => state().totalModels);
      const isStale = currentTotal === 0 || now - lastRefreshAt >= STALE_REFRESH_INTERVAL_MS;
      if (!isStale) {
        return;
      }
      if (refreshStateInFlight !== undefined || now - lastRefreshAttemptAt < REFRESH_THROTTLE_MS) {
        return;
      }
      const epoch = clientEpoch;
      queueMicrotask(() => {
        if (!ctx.signal.aborted && epoch === clientEpoch) {
          void refreshState(epoch);
        }
      });
    };

    const updatePolicy = async (patch: ZeroPolicyPatch): Promise<void> => {
      setBusy(true);
      try {
        const next = await getRpc().setPolicy(patch, getRpcOptions());
        if (!ctx.signal.aborted) {
          setState(next);
          if (patch.groupBy !== undefined) {
            setGroupBy(next.policy.groupBy);
          }
          if (patch.sortBy !== undefined) {
            setSortBy(next.policy.sortBy);
          }
          setLastError(undefined);
          lastRefreshAt = Date.now();
          await refreshCatalog();
        }
      } catch (error) {
        if (!ctx.signal.aborted) {
          reportError("Update policy failed", error);
        }
      } finally {
        if (!ctx.signal.aborted) {
          setBusy(false);
        }
      }
    };

    const triggerRegistrySync = async (): Promise<void> => {
      setBusy(true);
      try {
        await getRpc().syncRegistry({ force: true }, getRpcOptions());
        await refreshAll();
      } catch (error) {
        if (!ctx.signal.aborted) {
          reportError("Registry sync failed", error);
        }
      } finally {
        if (!ctx.signal.aborted) {
          setBusy(false);
        }
      }
    };

    const handleUseModel = async (
      entry: CatalogEntry,
      screenOverride?: AdaptiveScreenLike,
      sessionIDOverride?: string,
    ): Promise<void> => {
      setBusy(true);
      try {
        const outcome = await switchActiveModel(
          {
            screen: getCurrentScreen(screenOverride),
            sessionClient: getSessionClient(),
            currentSessionID: getCurrentSessionID(sessionIDOverride),
          },
          {
            providerID: entry.providerID,
            modelID: entry.modelID,
            variant: entry.variants[0],
            sessionID: sessionIDOverride,
          },
        );
        if (!ctx.signal.aborted) {
          if (outcome.ok) {
            setLastError(undefined);
            ctx.toast.show({
              title: "Model Switched",
              description: `${entry.providerID}/${entry.modelID} (${outcome.via})`,
              variant: "default",
            });
          } else {
            setLastError(outcome.detail ?? "Unable to switch model.");
          }
        }
      } catch (error) {
        if (!ctx.signal.aborted) {
          reportError("Switch model failed", error);
        }
      } finally {
        if (!ctx.signal.aborted) {
          setBusy(false);
        }
      }
    };

    const handleSetDefaultModel = async (
      entry: CatalogEntry,
      sessionIDOverride?: string,
    ): Promise<void> => {
      const rpc = getRpc();
      if (typeof rpc.setDefaultModel !== "function") {
        return;
      }
      setBusy(true);
      try {
        await setDefaultModelForNewChats(
          (input) => rpc.setDefaultModel(input, getRpcOptions()),
          {
            providerID: entry.providerID,
            modelID: entry.modelID,
            variant: entry.variants[0],
            sessionID: getCurrentSessionID(sessionIDOverride),
          },
        );
        if (!ctx.signal.aborted) {
          setLastError(undefined);
          await refreshState();
          ctx.toast.show({
            title: "Default Model Updated",
            description: `${entry.providerID}/${entry.modelID}`,
            variant: "default",
          });
        }
      } catch (error) {
        if (!ctx.signal.aborted) {
          reportError("Set default model failed", error);
        }
      } finally {
        if (!ctx.signal.aborted) {
          setBusy(false);
        }
      }
    };

    const handleStartChat = async (entry: CatalogEntry): Promise<void> => {
      setBusy(true);
      try {
        const outcome = await startChatWithModel(getSessionClient(), {
          providerID: entry.providerID,
          modelID: entry.modelID,
          variant: entry.variants[0],
          title: `Zero · ${entry.name}`,
        });
        if (!ctx.signal.aborted) {
          if (outcome.ok) {
            setLastError(undefined);
            ctx.toast.show({
              title: "Started New Chat",
              description: `${entry.providerID}/${entry.modelID}`,
              variant: "default",
            });
          } else {
            setLastError(outcome.detail ?? "Unable to start new chat.");
          }
        }
      } catch (error) {
        if (!ctx.signal.aborted) {
          reportError("Start chat failed", error);
        }
      } finally {
        if (!ctx.signal.aborted) {
          setBusy(false);
        }
      }
    };

    const handleClearCooldown = async (key?: string): Promise<void> => {
      const rpc = getRpc();
      if (typeof rpc.clearCooldown !== "function") {
        return;
      }
      setBusy(true);
      try {
        await rpc.clearCooldown(
          key !== undefined ? { key } : { all: true },
          getRpcOptions(),
        );
        if (!ctx.signal.aborted) {
          setLastError(undefined);
          await refreshAll();
        }
      } catch (error) {
        if (!ctx.signal.aborted) {
          reportError("Clear cooldown failed", error);
        }
      } finally {
        if (!ctx.signal.aborted) {
          setBusy(false);
        }
      }
    };

    const handleFailoverNext = async (
      target: { readonly fromProviderID: string; readonly fromModelID: string },
      sessionIDOverride?: string,
    ): Promise<void> => {
      const rpc = getRpc();
      if (typeof rpc.failoverNext !== "function") {
        return;
      }
      setBusy(true);
      try {
        const sessionID = getCurrentSessionID(sessionIDOverride);
        const outcome = await rpc.failoverNext(
          {
            fromProviderID: target.fromProviderID,
            fromModelID: target.fromModelID,
            reason: "manual_trigger",
            ...(sessionID !== undefined ? { sessionID } : {}),
          },
          getRpcOptions(),
        );
        if (!ctx.signal.aborted) {
          setLastError(undefined);
          ctx.toast.show({
            title: "Zero Failover",
            description: `${outcome.event.fromProviderID}/${outcome.event.fromModelID} -> ${outcome.event.toProviderID}/${outcome.event.toModelID}`,
            variant: "default",
          });
          await refreshAll();
        }
      } catch (error) {
        if (!ctx.signal.aborted) {
          reportError("Failover failed", error);
        }
      } finally {
        if (!ctx.signal.aborted) {
          setBusy(false);
        }
      }
    };

    const handleOpenDocs = (url: string): void => {
      openExternalDocsUrl(ctx.system, url);
    };

    const handleConnectProvider = (provider: ProviderMeta): void => {
      const outcome = connectProviderInHost(ctx.commands, ctx.layout);
      if (!outcome.ok) {
        ctx.toast.show({
          title: "Connect Provider",
          description: `Run /connect or opencode auth login for ${provider.name}.`,
          variant: "default",
        });
      }
    };

    const handleCopySetup = async (provider: ProviderMeta): Promise<void> => {
      try {
        const res = await copyProviderSetupSnippet(ctx.system, provider);
        if (!ctx.signal.aborted) {
          ctx.toast.show({
            title: res.ok ? "Setup Copied" : "Setup Snippet",
            description: res.ok ? `${provider.name} setup copied to clipboard.` : res.snippet,
            variant: "default",
          });
        }
      } catch (error) {
        if (!ctx.signal.aborted) {
          reportError("Copy setup failed", error);
        }
      }
    };

    const openZeroDialog = (): void => {
      void refreshAll();
      ctx.dialogs.open((dialog) => (
        <ZeroCommandDialog
          ui={ctx.ui}
          state={state()}
          entries={entries()}
          providers={providers()}
          busy={busy()}
          lastError={lastError()}
          onUpdatePolicy={(patch) => void updatePolicy(patch)}
          onSyncRegistry={() => void triggerRegistrySync()}
          onOpenSettings={() => ctx.layout.settings("zero")}
          onClose={dialog.close}
          onUseModel={(entry) => void handleUseModel(entry)}
          onSetDefault={(entry) => void handleSetDefaultModel(entry)}
          onStartChat={(entry) => void handleStartChat(entry)}
        />
      ));
    };

    const openZeroSidePanel = (sessionOverride?: SessionRef): void => {
      const session =
        sessionOverride ??
        (typeof ctx.sessions?.current === "function" ? ctx.sessions.current() : undefined);
      if (session !== undefined && typeof ctx.layout?.open === "function") {
        ctx.layout.open(`${ctx.id}:workspace`, session, { tab: "open" });
        return;
      }
      openZeroDialog();
    };

    const panelTab: PanelTab = {
      id: "workspace",
      title: "Zero",
      draggable: true,
      closable: "hover",
      fallback: false,
    };

    ctx.add(Panel, {
      id: "zero",
      region: "side",
      list: (input) => (input.open.includes(panelTab.id) ? [panelTab] : []),
      render: (panelProps: PanelProps) => (
        <ZeroSidePanel
          ui={ctx.ui}
          state={state()}
          entries={entries()}
          providers={providers()}
          activeModel={getActiveModel(panelProps?.screen)}
          activeTab={activeTab()}
          search={search()}
          groupBy={groupBy()}
          sortBy={sortBy()}
          facets={facets()}
          busy={busy()}
          lastError={lastError()}
          onSelectTab={setActiveTab}
          onOpenDialog={openZeroDialog}
          onSearchChange={setSearch}
          onGroupByChange={(axis) => setGroupBy(axis)}
          onSortByChange={(axis) => setSortBy(axis)}
          onToggleFacet={(key) => setFacets((prev) => toggleExplorerFacet(prev, key))}
          onUseModel={(entry) =>
            void handleUseModel(entry, panelProps?.screen, panelProps?.session?.id)
          }
          onSetDefault={(entry) => void handleSetDefaultModel(entry, panelProps?.session?.id)}
          onStartChat={(entry) => void handleStartChat(entry)}
          onClearCooldown={(key) => void handleClearCooldown(key)}
          onClearAllCooldowns={() => void handleClearCooldown(undefined)}
          onFailoverNext={(target) => void handleFailoverNext(target, panelProps?.session?.id)}
          onOpenDocs={handleOpenDocs}
          onConnectProvider={handleConnectProvider}
          onCopySetup={(provider) => void handleCopySetup(provider)}
        />
      ),
    });

    ctx.add(ComposerPill, {
      id: "zero-status",
      order: 10,
      show: (pillProps: ComposerPillProps): ComposerPillView => {
        const currentState = state();
        maybeRefreshIfStale();
        const activeModel = getActiveModel(pillProps?.screen);
        const activeEntry = findMatchingEntry(entries(), activeModel);
        const sessionID = pillProps?.session?.id;

        return buildComposerPillView({
          state: currentState,
          activeModel,
          activeEntry,
          onOpenDialog: openZeroDialog,
          onTogglePolicy: () => void updatePolicy({ enabled: !currentState.policy.enabled }),
          onOpenSidePanel: () => openZeroSidePanel(pillProps?.session),
          onSyncRegistry: () => void triggerRegistrySync(),
          onOpenSettings: () => ctx.layout.settings("zero"),
          onFailoverNext:
            activeModel !== undefined
              ? () =>
                  void handleFailoverNext(
                    {
                      fromProviderID: activeModel.providerID,
                      fromModelID: activeModel.modelID,
                    },
                    sessionID,
                  )
              : undefined,
          onClearCooldowns:
            currentState.activeCooldowns.length > 0
              ? () => void handleClearCooldown(undefined)
              : undefined,
        });
      },
    });

    ctx.add(TitlebarItem, () => buildTitlebarItemView(state(), busy(), openZeroDialog));

    ctx.add(MenuItem, () => {
      const currentState = state();
      const session =
        typeof ctx.sessions?.current === "function" ? ctx.sessions.current() : undefined;
      const panelState =
        session !== undefined && typeof ctx.layout?.state === "function"
          ? ctx.layout.state(`${ctx.id}:workspace`, session)
          : "closed";
      const isOpened = panelState !== "closed";

      return {
        menu: "session.panel" as const,
        id: "zero-panel",
        title: "Zero Explorer",
        icon: "models" as const,
        keybind: "zero.panel",
        description: `${currentState.visibleModels}/${currentState.totalModels} $0`,
        ...(isOpened ? { opened: true } : {}),
        run: () => openZeroSidePanel(),
      };
    });

    ctx.add(Command, {
      id: "zero.panel",
      title: "Open Zero Side Panel",
      description: "Open the Zero Explorer, Pools & Setup Wizard side panel",
      group: "Zero",
      section: "model",
      slash: {
        name: "zero-panel",
      },
      run: () => {
        openZeroSidePanel();
      },
    });

    ctx.add(Command, {
      id: "zero",
      title: "Zero Workspace",
      description: "Open the $0-first model picker, policy controls, and failover status",
      keywords: "zero free models openrouter failover policy",
      group: "Zero",
      section: "model",
      bind: "mod+shift+z",
      slash: {
        name: "zero",
      },
      run: () => {
        openZeroDialog();
      },
    });

    ctx.add(SettingsPage, {
      id: "zero",
      title: "Zero",
      icon: "models",
      entries: ZERO_SETTINGS_ENTRIES,
      render: () => (
        <ZeroSettingsPage
          ui={ctx.ui}
          state={state()}
          busy={busy()}
          lastError={lastError()}
          onUpdatePolicy={(patch) => void updatePolicy(patch)}
          onSyncRegistry={() => void triggerRegistrySync()}
        />
      ),
    });

    let disposeSyncEffect: (() => void) | undefined;
    createRoot((dispose) => {
      disposeSyncEffect = dispose;
      createEffect(() => {
        const client = ctx.client;
        const serverIds = typeof ctx.servers?.list === "function" ? ctx.servers.list() : [];
        const serverSnapshots = serverIds.map((id) => {
          const ref = ctx.servers.get(id);
          return { id, connected: ref?.connected === true, client: ref?.client };
        });
        const hasServers = serverSnapshots.length > 0;
        const anyConnected = serverSnapshots.some((item) => item.connected);

        const epoch = ++clientEpoch;
        const rpc = client.rpc(ZeroRpc);

        const stopStateEvents = rpc.events.on(
          "stateChanged",
          (event) => {
            if (!ctx.signal.aborted && epoch === clientEpoch) {
              applyServerState(event.data.state);
              lastRefreshAt = Date.now();
              void refreshCatalog(epoch);
            }
          },
          { signal: ctx.signal },
        );

        const stopFailoverEvents = rpc.events.on(
          "failoverTriggered",
          (event) => {
            if (!ctx.signal.aborted && epoch === clientEpoch) {
              const ev = event.data.event;
              ctx.toast.show({
                title: "Zero 429 Failover",
                description: `${ev.fromProviderID}/${ev.fromModelID} -> ${ev.toProviderID}/${ev.toModelID}`,
                variant: "default",
              });
            }
          },
          { signal: ctx.signal },
        );

        onCleanup(() => {
          stopStateEvents();
          stopFailoverEvents();
        });

        if (!hasServers || anyConnected) {
          void refreshAll(epoch);
        }
      });
    });

    return () => {
      disposeSyncEffect?.();
    };
  },
});
