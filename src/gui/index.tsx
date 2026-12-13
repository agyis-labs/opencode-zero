import { createSignal, For, Show } from "solid-js";
import {
  Command,
  ComposerPill,
  Panel,
  Plugin,
  SettingsPage,
  type ComposerPillTone,
  type ComposerPillView,
  type PanelTab,
} from "@opencode/plugin/gui";
import { ZeroRpc, type ZeroPolicyPatch } from "../rpc/contract.ts";
import {
  DEFAULT_ZERO_POLICY,
  type GroupByAxis,
  type PriceCeiling,
  type SortAxis,
  type ZeroState,
} from "../shared/types.ts";

const INITIAL_STATE: ZeroState = {
  policy: DEFAULT_ZERO_POLICY,
  registryVersion: "0.0.0",
  registrySource: "embedded",
  registryUpdatedAt: "",
  totalModels: 0,
  visibleModels: 0,
  activeCooldowns: [],
  recentFailovers: [],
};

const PRICE_CEILING_OPTIONS: ReadonlyArray<{ readonly value: PriceCeiling; readonly label: string }> =
  [
    { value: "off", label: "$0 strictly (off)" },
    { value: "0.10", label: "<= $0.10 / 1M tokens" },
    { value: "0.25", label: "<= $0.25 / 1M tokens" },
    { value: "0.50", label: "<= $0.50 / 1M tokens" },
  ];

const GROUP_BY_OPTIONS: ReadonlyArray<{ readonly value: GroupByAxis; readonly label: string }> = [
  { value: "family", label: "Model family" },
  { value: "exact_model", label: "Exact model" },
  { value: "provider", label: "Provider" },
  { value: "flat", label: "Flat list" },
];

const SORT_BY_OPTIONS: ReadonlyArray<{ readonly value: SortAxis; readonly label: string }> = [
  { value: "context_desc", label: "Context window (largest)" },
  { value: "context_asc", label: "Context window (smallest)" },
  { value: "name_asc", label: "Name (A-Z)" },
  { value: "model_id_asc", label: "Model ID (A-Z)" },
  { value: "price_asc", label: "Price (lowest)" },
  { value: "release_desc", label: "Release date (newest)" },
  { value: "pool_size_desc", label: "Pool size (largest)" },
];

function formatDefaultModel(state: ZeroState): string {
  if (state.defaultModel === undefined) {
    return "Not set";
  }
  const suffix =
    state.defaultModel.variant !== undefined ? ` (${state.defaultModel.variant})` : "";
  return `${state.defaultModel.providerID}/${state.defaultModel.modelID}${suffix}`;
}

export default Plugin.define({
  setup(ctx) {
    const [state, setState] = createSignal<ZeroState>(INITIAL_STATE);
    const [busy, setBusy] = createSignal(false);
    const [lastError, setLastError] = createSignal<string | undefined>(undefined);

    const reportError = (action: string, error: unknown): void => {
      const detail = error instanceof Error ? error.message : String(error);
      setLastError(`${action}: ${detail}`);
    };

    const refreshState = async (): Promise<void> => {
      try {
        const next = await ctx.client.rpc(ZeroRpc).getState({}, { signal: ctx.signal });
        if (!ctx.signal.aborted) {
          setState(next);
          setLastError(undefined);
        }
      } catch (error) {
        if (!ctx.signal.aborted) {
          reportError("Load state failed", error);
        }
      }
    };

    const updatePolicy = async (patch: ZeroPolicyPatch): Promise<void> => {
      setBusy(true);
      try {
        const next = await ctx.client.rpc(ZeroRpc).setPolicy(patch, { signal: ctx.signal });
        if (!ctx.signal.aborted) {
          setState(next);
          setLastError(undefined);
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
        await ctx.client.rpc(ZeroRpc).syncRegistry({ force: true }, { signal: ctx.signal });
        await refreshState();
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

    const openZeroDialog = (): void => {
      void refreshState();
      ctx.dialogs.open((dialog) => (
        <ctx.ui.Dialog
          title="OpenCode Zero ($0 Workspace)"
          description="Manage your $0-first open-model policy, cooldowns, and registry."
          size="large"
          footer={
            <div style={{ display: "flex", gap: "8px" }}>
              <ctx.ui.Button
                variant="neutral"
                busy={busy()}
                onClick={() => void triggerRegistrySync()}
              >
                Sync Registry
              </ctx.ui.Button>
              <ctx.ui.Button
                variant="neutral"
                onClick={() => {
                  dialog.close();
                  ctx.layout.settings("zero");
                }}
              >
                Settings
              </ctx.ui.Button>
              <ctx.ui.Button variant="contrast" onClick={dialog.close}>
                Done
              </ctx.ui.Button>
            </div>
          }
        >
          <div style={{ display: "flex", "flex-direction": "column", gap: "12px" }}>
            <ctx.ui.Switch
              label="Zero-Bill Policy Enabled"
              description="Filter catalog to $0 open models and guard against billable traps."
              checked={state().policy.enabled}
              disabled={busy()}
              onChange={(checked) => void updatePolicy({ enabled: checked })}
            />
            <ctx.ui.Switch
              label="Hide Billable Models"
              description="Keep paid models and billable routers hidden unless under ceiling."
              checked={state().policy.hideBillable}
              disabled={busy()}
              onChange={(checked) => void updatePolicy({ hideBillable: checked })}
            />
            <ctx.ui.Switch
              label="Auto-Failover on HTTP 429"
              description="Switch to a healthy same-family $0 sibling when rate-limited."
              checked={state().policy.autoFailoverOn429}
              disabled={busy()}
              onChange={(checked) => void updatePolicy({ autoFailoverOn429: checked })}
            />
            <div>
              <strong>Visible models:</strong> {state().visibleModels} / {state().totalModels}
            </div>
            <div>
              <strong>Default model:</strong> {formatDefaultModel(state())}
            </div>
            <div>
              <strong>Active cooldowns:</strong> {state().activeCooldowns.length}
            </div>
            <Show when={lastError()}>
              {(message) => <div role="alert">{message()}</div>}
            </Show>
          </div>
        </ctx.ui.Dialog>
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
      render: () => (
        <div style={{ padding: "12px", display: "flex", "flex-direction": "column", gap: "10px" }}>
          <div style={{ display: "flex", "justify-content": "space-between", "align-items": "center" }}>
            <strong>OpenCode Zero</strong>
            <ctx.ui.Button size="small" variant="neutral" onClick={openZeroDialog}>
              /zero
            </ctx.ui.Button>
          </div>
          <div>
            Mode: {state().policy.enabled ? "$0 Guard Active" : "Policy Off"}
          </div>
          <div>
            Models: {state().visibleModels} visible / {state().totalModels} total
          </div>
          <div>Default: {formatDefaultModel(state())}</div>
          <div>
            Registry: v{state().registryVersion} ({state().registrySource})
          </div>
          <Show when={state().activeCooldowns.length > 0}>
            <div>
              <strong>Active Cooldowns ({state().activeCooldowns.length})</strong>
              <For each={state().activeCooldowns}>
                {(entry) => (
                  <div>
                    {entry.providerID}/{entry.modelID} ({entry.reason})
                  </div>
                )}
              </For>
            </div>
          </Show>
          <Show when={lastError()}>
            {(message) => <div role="alert">{message()}</div>}
          </Show>
        </div>
      ),
    });

    ctx.add(ComposerPill, {
      id: "zero-status",
      order: 10,
      show: (): ComposerPillView => {
        const current = state();
        const cooldownCount = current.activeCooldowns.length;
        const policyEnabled = current.policy.enabled;
        const label = policyEnabled
          ? `$0 · ${current.visibleModels} models`
          : `Zero Off · ${current.visibleModels}`;
        const tone: ComposerPillTone | undefined =
          cooldownCount > 0 ? "warning" : policyEnabled ? "success" : undefined;

        return {
          label,
          icon: "models",
          ...(tone !== undefined ? { tone } : {}),
          title: "OpenCode Zero Workspace",
          rows: [
            {
              id: "open-dialog",
              label: "Open Zero Workspace (/zero)",
              icon: "sliders",
              run: openZeroDialog,
            },
            {
              id: "toggle-policy",
              label: policyEnabled ? "Disable $0 Filter" : "Enable $0 Filter",
              icon: "shield",
              run: () => void updatePolicy({ enabled: !policyEnabled }),
            },
            {
              id: "sync-registry",
              label: "Sync Curated Registry",
              icon: "refresh",
              detail: `v${current.registryVersion}`,
              run: () => void triggerRegistrySync(),
            },
          ],
        };
      },
    });

    ctx.add(Command, {
      id: "zero",
      title: "Zero Workspace",
      description: "Open the $0-first model workspace and policy controls",
      keywords: "zero free models openrouter failover policy",
      group: "Zero",
      section: "model",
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
      entries: [
        {
          id: "zero",
          title: "Zero",
          description: "$0-first open-model workspace settings",
          keywords: "zero free open models failover",
        },
        {
          id: "zero.enabled",
          title: "Zero-Bill Policy",
          description: "Enable or disable the $0-first catalog filter",
        },
        {
          id: "zero.priceCeiling",
          title: "Price Ceiling",
          description: "Optional max $/1M token ceiling for low-cost models",
        },
        {
          id: "zero.autoFailover",
          title: "Auto-Failover on 429",
          description: "Automatically switch to a healthy sibling on rate limit",
        },
      ],
      render: () => (
        <ctx.ui.SettingsLayout
          title="Zero"
          description="Configure $0-first model visibility, grouping, sorting, and 429 failover."
          actions={
            <ctx.ui.Button
              variant="neutral"
              busy={busy()}
              onClick={() => void triggerRegistrySync()}
            >
              Sync Registry
            </ctx.ui.Button>
          }
        >
          <ctx.ui.SettingsSection title="Zero-Bill Guard">
            <ctx.ui.SettingsRow
              id="zero.enabled"
              title="Enable Zero-Bill Policy"
              description="Filter the catalog to $0 open models and hide billable traps."
            >
              <ctx.ui.Switch
                label="Enable Zero-Bill Policy"
                hideLabel
                checked={state().policy.enabled}
                disabled={busy()}
                onChange={(checked) => void updatePolicy({ enabled: checked })}
              />
            </ctx.ui.SettingsRow>
            <ctx.ui.SettingsRow
              id="zero.priceCeiling"
              title="Price Ceiling"
              description="Allow low-cost models up to this $/1M token threshold."
            >
              <ctx.ui.Select
                label="Price Ceiling"
                options={PRICE_CEILING_OPTIONS}
                value={state().policy.priceCeiling}
                disabled={busy()}
                onChange={(value) => void updatePolicy({ priceCeiling: value })}
              />
            </ctx.ui.SettingsRow>
            <ctx.ui.SettingsRow
              id="zero.autoFailover"
              title="Auto-Failover on HTTP 429"
              description="Switch to a healthy same-family $0 sibling on rate limit."
            >
              <ctx.ui.Switch
                label="Auto-Failover on HTTP 429"
                hideLabel
                checked={state().policy.autoFailoverOn429}
                disabled={busy()}
                onChange={(checked) => void updatePolicy({ autoFailoverOn429: checked })}
              />
            </ctx.ui.SettingsRow>
          </ctx.ui.SettingsSection>
          <ctx.ui.SettingsSection title="Catalog Organization">
            <ctx.ui.SettingsRow
              title="Group Models By"
              description="Organize models by canonical family, exact model, provider, or flat."
            >
              <ctx.ui.Select
                label="Group Models By"
                options={GROUP_BY_OPTIONS}
                value={state().policy.groupBy}
                disabled={busy()}
                onChange={(value) => void updatePolicy({ groupBy: value })}
              />
            </ctx.ui.SettingsRow>
            <ctx.ui.SettingsRow
              title="Sort Models By"
              description="Default ordering for catalog groups and entries."
            >
              <ctx.ui.Select
                label="Sort Models By"
                options={SORT_BY_OPTIONS}
                value={state().policy.sortBy}
                disabled={busy()}
                onChange={(value) => void updatePolicy({ sortBy: value })}
              />
            </ctx.ui.SettingsRow>
          </ctx.ui.SettingsSection>
        </ctx.ui.SettingsLayout>
      ),
    });

    const stopStateEvents = ctx.client.rpc(ZeroRpc).events.on(
      "stateChanged",
      (event) => {
        if (!ctx.signal.aborted) {
          setState(event.data.state);
        }
      },
      { signal: ctx.signal },
    );

    const stopFailoverEvents = ctx.client.rpc(ZeroRpc).events.on(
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

    void refreshState();

    return () => {
      stopStateEvents();
      stopFailoverEvents();
    };
  },
});
