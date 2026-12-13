/** @jsxImportSource @opentui/solid */
import { createSignal } from "solid-js";
import { Plugin } from "@opencode/plugin/tui";
import { ZeroRpc } from "../rpc/contract.ts";
import { DEFAULT_ZERO_POLICY, type ZeroState } from "../shared/types.ts";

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

const ZERO_PANEL_NAME = "zero";
const ZERO_ROUTE_NAME = "zero";

function formatSummary(state: ZeroState): string {
  const mode = state.policy.enabled ? "$0" : "OFF";
  const cooldownSuffix =
    state.activeCooldowns.length > 0 ? ` · ${state.activeCooldowns.length} cd` : "";
  return `[Zero ${mode} · ${state.visibleModels}/${state.totalModels}${cooldownSuffix}]`;
}

export default Plugin.define({
  id: "@agyis-labs/opencode-zero",
  setup(ctx) {
    const [state, setState] = createSignal<ZeroState>(INITIAL_STATE);
    const [lastError, setLastError] = createSignal<string | undefined>(undefined);

    const refreshState = async (): Promise<void> => {
      try {
        const next = await ctx.client.rpc(ZeroRpc).getState({});
        setState(next);
        setLastError(undefined);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        setLastError(detail);
      }
    };

    const toggleZeroPolicy = async (): Promise<void> => {
      try {
        const next = await ctx.client.rpc(ZeroRpc).setPolicy({
          enabled: !state().policy.enabled,
        });
        setState(next);
        setLastError(undefined);
        ctx.ui.toast.show({
          title: "OpenCode Zero",
          message: next.policy.enabled
            ? `$0 filter enabled (${next.visibleModels} visible)`
            : "Zero filter disabled",
          variant: "info",
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        setLastError(detail);
        ctx.ui.toast.show({
          title: "OpenCode Zero",
          message: `Failed to toggle policy: ${detail}`,
          variant: "error",
        });
      }
    };

    ctx.keymap.layer(() => ({
      commands: [
        {
          id: "zero.open",
          title: "Open Zero Workspace",
          description: "Open the $0-first model workspace panel",
          group: "Zero",
          palette: true,
          slash: {
            name: "zero",
          },
          run: () => {
            void refreshState();
            const opened = ctx.ui.panel.open(ZERO_PANEL_NAME);
            if (!opened) {
              ctx.ui.router.navigate({ type: "plugin", name: ZERO_ROUTE_NAME });
            }
          },
        },
        {
          id: "zero.toggle",
          title: "Toggle Zero $0 Filter",
          description: "Enable or disable the $0-first model catalog policy",
          group: "Zero",
          palette: true,
          run: () => {
            void toggleZeroPolicy();
          },
        },
      ],
    }));

    const removeFooterSlot = ctx.ui.slot({
      append: "prompt.footer.status",
      render: () => <text>{formatSummary(state())}</text>,
    });

    const removePanelSlot = ctx.ui.slot({
      append: "session.panel",
      render: (panel) => {
        if (panel.name !== ZERO_PANEL_NAME) {
          return null;
        }
        const current = state();
        const defaultLabel =
          current.defaultModel !== undefined
            ? `${current.defaultModel.providerID}/${current.defaultModel.modelID}`
            : "none";
        return (
          <box flexDirection="column" padding={1}>
            <text>OpenCode Zero ($0 Workspace)</text>
            <text>
              Policy: {current.policy.enabled ? "Enabled ($0-first)" : "Disabled"}
            </text>
            <text>
              Catalog: {current.visibleModels} visible / {current.totalModels} total
            </text>
            <text>Default: {defaultLabel}</text>
            <text>
              Registry: v{current.registryVersion} ({current.registrySource})
            </text>
            <text>Active cooldowns: {current.activeCooldowns.length}</text>
            {lastError() !== undefined ? <text>Error: {lastError()}</text> : null}
          </box>
        );
      },
    });

    const removeRoute = ctx.ui.router.register({
      name: ZERO_ROUTE_NAME,
      render: () => {
        const current = state();
        return (
          <box flexDirection="column" padding={1}>
            <text>OpenCode Zero — $0-First Open-Model Workspace</text>
            <text>
              Policy: {current.policy.enabled ? "Enabled" : "Disabled"} · Ceiling:{" "}
              {current.policy.priceCeiling} · Group: {current.policy.groupBy}
            </text>
            <text>
              Models: {current.visibleModels} visible / {current.totalModels} total
            </text>
            <text>Cooldowns: {current.activeCooldowns.length}</text>
            {lastError() !== undefined ? <text>Error: {lastError()}</text> : null}
          </box>
        );
      },
    });

    const stopStateEvents = ctx.client.rpc(ZeroRpc).events.on("stateChanged", (event) => {
      setState(event.data.state);
    });

    const stopFailoverEvents = ctx.client.rpc(ZeroRpc).events.on("failoverTriggered", (event) => {
      const ev = event.data.event;
      ctx.ui.toast.show({
        title: "Zero 429 Failover",
        message: `${ev.fromProviderID}/${ev.fromModelID} -> ${ev.toProviderID}/${ev.toModelID}`,
        variant: "warning",
      });
    });

    void refreshState();

    return () => {
      stopStateEvents();
      stopFailoverEvents();
      removeFooterSlot();
      removePanelSlot();
      removeRoute();
    };
  },
});
