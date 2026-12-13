import { For, Show } from "solid-js";
import type { ZeroDefaultModel, ZeroState } from "../../shared/types.ts";
import { formatCooldownRemaining, type GuiUi } from "../types.ts";

export interface PoolsHealthTabProps {
  readonly ui: GuiUi;
  readonly state: ZeroState;
  readonly activeModel?: ZeroDefaultModel | undefined;
  readonly busy: boolean;
  readonly onClearCooldown: (key: string) => void;
  readonly onClearAllCooldowns: () => void;
  readonly onFailoverNext: (target: {
    readonly fromProviderID: string;
    readonly fromModelID: string;
  }) => void;
}

export function PoolsHealthTab(props: PoolsHealthTabProps) {
  const resolveFailoverSource = (): {
    readonly fromProviderID: string;
    readonly fromModelID: string;
  } | undefined => {
    if (props.activeModel !== undefined) {
      return {
        fromProviderID: props.activeModel.providerID,
        fromModelID: props.activeModel.modelID,
      };
    }
    if (props.state.defaultModel !== undefined) {
      return {
        fromProviderID: props.state.defaultModel.providerID,
        fromModelID: props.state.defaultModel.modelID,
      };
    }
    const firstCooldown = props.state.activeCooldowns[0];
    if (firstCooldown !== undefined) {
      return {
        fromProviderID: firstCooldown.providerID,
        fromModelID: firstCooldown.modelID,
      };
    }
    return undefined;
  };

  return (
    <div
      data-testid="zero-pools-tab"
      role="tabpanel"
      style={{ display: "flex", "flex-direction": "column", gap: "12px" }}
    >
      <section style={{ display: "flex", "flex-direction": "column", gap: "6px" }}>
        <div
          style={{
            display: "flex",
            "justify-content": "space-between",
            "align-items": "center",
            gap: "6px",
          }}
        >
          <strong>Manual Failover</strong>
          <props.ui.Button
            size="small"
            variant="contrast"
            disabled={props.busy || resolveFailoverSource() === undefined}
            onClick={() => {
              const source = resolveFailoverSource();
              if (source !== undefined) {
                props.onFailoverNext(source);
              }
            }}
          >
            Failover Next
          </props.ui.Button>
        </div>
        <div style={{ "font-size": "12px" }}>
          <Show
            when={resolveFailoverSource()}
            fallback={<span>Select or set a default model to trigger manual failover.</span>}
          >
            {(src) => (
              <span>
                Target: {src().fromProviderID}/{src().fromModelID}
              </span>
            )}
          </Show>
        </div>
      </section>

      <section style={{ display: "flex", "flex-direction": "column", gap: "6px" }}>
        <div
          style={{
            display: "flex",
            "justify-content": "space-between",
            "align-items": "center",
            gap: "6px",
          }}
        >
          <strong>Cooldown Ledger ({props.state.activeCooldowns.length})</strong>
          <Show when={props.state.activeCooldowns.length > 0}>
            <props.ui.Button
              size="small"
              variant="neutral"
              disabled={props.busy}
              onClick={() => props.onClearAllCooldowns()}
            >
              Clear All Cooldowns
            </props.ui.Button>
          </Show>
        </div>

        <Show
          when={props.state.activeCooldowns.length > 0}
          fallback={
            <div data-testid="zero-cooldowns-empty" style={{ "font-size": "12px" }}>
              All $0 endpoints are healthy with no active cooldowns.
            </div>
          }
        >
          <div style={{ display: "flex", "flex-direction": "column", gap: "6px" }}>
            <For each={props.state.activeCooldowns}>
              {(entry) => (
                <div
                  data-testid={`zero-cooldown-${entry.key}`}
                  style={{
                    border: "1px solid currentColor",
                    "border-radius": "6px",
                    padding: "6px",
                    display: "flex",
                    "justify-content": "space-between",
                    "align-items": "center",
                    gap: "8px",
                  }}
                >
                  <div style={{ display: "flex", "flex-direction": "column", gap: "2px" }}>
                    <strong>
                      {entry.providerID}/{entry.modelID}
                    </strong>
                    <span style={{ "font-size": "11px" }}>
                      {entry.reason}
                      {entry.statusCode !== undefined ? ` (HTTP ${entry.statusCode})` : ""} · hits:{" "}
                      {entry.hitCount} · ttl: {formatCooldownRemaining(entry.expiresAt)}
                    </span>
                  </div>
                  <props.ui.Button
                    size="small"
                    variant="neutral"
                    disabled={props.busy}
                    onClick={() => props.onClearCooldown(entry.key)}
                  >
                    Clear Cooldown
                  </props.ui.Button>
                </div>
              )}
            </For>
          </div>
        </Show>
      </section>

      <section style={{ display: "flex", "flex-direction": "column", gap: "6px" }}>
        <strong>Recent Failover Log ({props.state.recentFailovers.length})</strong>
        <Show
          when={props.state.recentFailovers.length > 0}
          fallback={
            <div data-testid="zero-failovers-empty" style={{ "font-size": "12px" }}>
              No failover events recorded yet.
            </div>
          }
        >
          <div style={{ display: "flex", "flex-direction": "column", gap: "6px" }}>
            <For each={props.state.recentFailovers}>
              {(event) => (
                <div
                  data-testid={`zero-failover-${event.id}`}
                  style={{
                    border: "1px solid currentColor",
                    "border-radius": "6px",
                    padding: "6px",
                    display: "flex",
                    "flex-direction": "column",
                    gap: "2px",
                  }}
                >
                  <div>
                    <strong>
                      {event.fromProviderID}/{event.fromModelID}
                    </strong>{" "}
                    -&gt;{" "}
                    <strong>
                      {event.toProviderID}/{event.toModelID}
                    </strong>
                  </div>
                  <div style={{ "font-size": "11px" }}>
                    Family: {event.familyID} · Reason: {event.reason}
                    {event.statusCode !== undefined ? ` (HTTP ${event.statusCode})` : ""}
                    {event.action !== undefined ? ` · Action: ${event.action}` : ""}
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </section>
    </div>
  );
}
