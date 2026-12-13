import { createSignal } from "solid-js";
import {
  Command,
  ComposerPill,
  Panel,
  Plugin,
  SettingsPage,
  type ComposerPillProps,
  type ComposerPillView,
  type PanelProps,
  type PanelTab,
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
  openExternalDocsUrl,
  setDefaultModelForNewChats,
  startChatWithModel,
  switchActiveModel,
  type AdaptiveScreenLike,
  type AdaptiveSessionClientLike,
} from "./model-actions.ts";
import {
  buildComposerPillView,
  DEFAULT_EXPLORER_FACETS,
  INITIAL_ZERO_STATE,
  toggleExplorerFacet,
  type SidePanelTabId,
} from "./types.ts";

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

    const getRpc = () => ctx.client.rpc(ZeroRpc);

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

    const refreshCatalog = async (): Promise<void> => {
      const rpc = getRpc();
      if (typeof rpc.listCatalog !== "function") {
        return;
      }
      try {
        const res = await rpc.listCatalog(
          { includeHidden: true, groupBy: "flat" },
          { signal: ctx.signal },
        );
        if (!ctx.signal.aborted) {
          const flattened = res.groups.flatMap((group) => group.entries);
          setEntries(flattened);
        }
      } catch (error) {
        if (!ctx.signal.aborted) {
          reportError("Load catalog failed", error);
        }
      }
    };

    const refreshProviders = async (): Promise<void> => {
      const rpc = getRpc();
      if (typeof rpc.listProviders !== "function") {
        return;
      }
      try {
        const res = await rpc.listProviders({}, { signal: ctx.signal });
        if (!ctx.signal.aborted) {
          setProviders(res.providers);
        }
      } catch (error) {
        if (!ctx.signal.aborted) {
          reportError("Load providers failed", error);
        }
      }
    };

    const refreshState = async (): Promise<void> => {
      try {
        const next = await getRpc().getState({}, { signal: ctx.signal });
        if (!ctx.signal.aborted) {
          applyServerState(next);
          setLastError(undefined);
        }
      } catch (error) {
        if (!ctx.signal.aborted) {
          reportError("Load state failed", error);
        }
      }
    };

    const refreshAll = async (): Promise<void> => {
      await refreshState();
      await Promise.all([refreshCatalog(), refreshProviders()]);
    };

    const updatePolicy = async (patch: ZeroPolicyPatch): Promise<void> => {
      setBusy(true);
      try {
        const next = await getRpc().setPolicy(patch, { signal: ctx.signal });
        if (!ctx.signal.aborted) {
          setState(next);
          if (patch.groupBy !== undefined) {
            setGroupBy(next.policy.groupBy);
          }
          if (patch.sortBy !== undefined) {
            setSortBy(next.policy.sortBy);
          }
          setLastError(undefined);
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
        await getRpc().syncRegistry({ force: true }, { signal: ctx.signal });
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
          (input) => rpc.setDefaultModel(input, { signal: ctx.signal }),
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
          { signal: ctx.signal },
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
          { signal: ctx.signal },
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
        />
      ),
    });

    ctx.add(ComposerPill, {
      id: "zero-status",
      order: 10,
      show: (pillProps: ComposerPillProps): ComposerPillView => {
        const currentState = state();
        const activeModel = getActiveModel(pillProps?.screen);
        const activeEntry = findMatchingEntry(entries(), activeModel);
        const sessionID = pillProps?.session?.id;

        return buildComposerPillView({
          state: currentState,
          activeModel,
          activeEntry,
          onOpenDialog: openZeroDialog,
          onTogglePolicy: () => void updatePolicy({ enabled: !currentState.policy.enabled }),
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

    const stopStateEvents = getRpc().events.on(
      "stateChanged",
      (event) => {
        if (!ctx.signal.aborted) {
          applyServerState(event.data.state);
          void refreshCatalog();
        }
      },
      { signal: ctx.signal },
    );

    const stopFailoverEvents = getRpc().events.on(
      "failoverTriggered",
      (event) => {
        if (!ctx.signal.aborted) {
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

    void refreshAll();

    return () => {
      stopStateEvents();
      stopFailoverEvents();
    };
  },
});
