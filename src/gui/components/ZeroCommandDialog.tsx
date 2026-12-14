import { createMemo, createSignal, For, Show } from "solid-js";
import type { ZeroPolicyPatch } from "../../rpc/contract.ts";
import { exploreCatalog } from "../../shared/explorer.ts";
import type { CatalogEntry, ProviderMeta, ZeroState } from "../../shared/types.ts";
import {
  formatContextWindow,
  formatDefaultModel,
  formatEffectiveCost,
  formatTierLabel,
  type GuiUi,
} from "../types.ts";

export interface ZeroCommandDialogProps {
  readonly ui: GuiUi;
  readonly state: ZeroState;
  readonly entries: readonly CatalogEntry[];
  readonly providers: readonly ProviderMeta[];
  readonly busy: boolean;
  readonly lastError?: string | undefined;
  readonly onUpdatePolicy: (patch: ZeroPolicyPatch) => void;
  readonly onSyncRegistry: () => void;
  readonly onOpenSettings: () => void;
  readonly onClose: () => void;
  readonly onUseModel: (entry: CatalogEntry) => void;
  readonly onSetDefault: (entry: CatalogEntry) => void;
  readonly onStartChat: (entry: CatalogEntry) => void;
}

export function ZeroCommandDialog(props: ZeroCommandDialogProps) {
  const [query, setQuery] = createSignal("");

  const pickerResult = createMemo(() =>
    exploreCatalog(props.entries, {
      search: query(),
      groupBy: "flat",
      sortBy: props.state.policy.sortBy,
      providers: props.providers,
    }),
  );

  const flatEntries = createMemo(() => pickerResult().groups.flatMap((group) => group.entries));

  return (
    <props.ui.Dialog
      title="OpenCode Zero ($0 Workspace)"
      description="Quick-switch $0 open models, manage policy guards, and sync the curated registry."
      size="large"
      footer={
        <div style={{ display: "flex", gap: "8px" }}>
          <props.ui.Button
            variant="neutral"
            busy={props.busy}
            onClick={() => props.onSyncRegistry()}
          >
            Sync Registry Now
          </props.ui.Button>
          <props.ui.Button
            variant="neutral"
            onClick={() => {
              props.onClose();
              props.onOpenSettings();
            }}
          >
            Settings
          </props.ui.Button>
          <props.ui.Button variant="contrast" onClick={() => props.onClose()}>
            Done
          </props.ui.Button>
        </div>
      }
    >
      <div
        data-testid="zero-command-dialog"
        style={{ display: "flex", "flex-direction": "column", gap: "12px" }}
      >
        <input
          data-testid="zero-dialog-search"
          type="search"
          aria-label="Quick pick model"
          placeholder="Filter $0 models by name, family, or provider..."
          value={query()}
          onInput={(event) => setQuery(event.currentTarget.value)}
          style={{
            padding: "6px 8px",
            border: "1px solid currentColor",
            "border-radius": "4px",
          }}
        />

        <Show when={flatEntries().length > 0}>
          <div
            data-testid="zero-dialog-model-list"
            style={{
              display: "flex",
              "flex-direction": "column",
              gap: "6px",
              "max-height": "220px",
              "overflow-y": "auto",
            }}
          >
            <For each={flatEntries().slice(0, 20)}>
              {(entry) => (
                <div
                  data-testid={`zero-dialog-model-${entry.key}`}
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
                    <strong>{entry.name}</strong>
                    <span style={{ "font-size": "11px" }}>
                      {entry.providerID}/{entry.modelID} · {formatTierLabel(entry.tier)} ·{" "}
                      {formatContextWindow(entry.contextLimit)} ·{" "}
                      {formatEffectiveCost(entry.effectiveCostPerMillion)}
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: "4px" }}>
                    <props.ui.Button
                      size="small"
                      variant="contrast"
                      disabled={props.busy}
                      onClick={() => {
                        props.onUseModel(entry);
                        props.onClose();
                      }}
                    >
                      Use
                    </props.ui.Button>
                    <props.ui.Button
                      size="small"
                      variant="neutral"
                      disabled={props.busy}
                      onClick={() => props.onSetDefault(entry)}
                    >
                      Default
                    </props.ui.Button>
                    <props.ui.Button
                      size="small"
                      variant="neutral"
                      disabled={props.busy}
                      onClick={() => {
                        props.onStartChat(entry);
                        props.onClose();
                      }}
                    >
                      New Chat
                    </props.ui.Button>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>

        <div style={{ display: "flex", "flex-direction": "column", gap: "8px" }}>
          <div
            style={{
              display: "flex",
              "justify-content": "space-between",
              "align-items": "center",
              gap: "12px",
            }}
          >
            <div style={{ display: "flex", "flex-direction": "column", gap: "2px" }}>
              <strong style={{ "font-size": "13px" }}>Zero-Bill Policy Enabled</strong>
              <span style={{ "font-size": "12px", opacity: "0.75" }}>
                Filter catalog to $0 open models and guard against billable traps.
              </span>
            </div>
            <props.ui.Switch
              label="Zero-Bill Policy Enabled"
              hideLabel
              checked={props.state.policy.enabled}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ enabled: checked })}
            />
          </div>
          <div
            style={{
              display: "flex",
              "justify-content": "space-between",
              "align-items": "center",
              gap: "12px",
            }}
          >
            <div style={{ display: "flex", "flex-direction": "column", gap: "2px" }}>
              <strong style={{ "font-size": "13px" }}>Hide Billable Models</strong>
              <span style={{ "font-size": "12px", opacity: "0.75" }}>
                Keep paid models and billable routers hidden unless under ceiling.
              </span>
            </div>
            <props.ui.Switch
              label="Hide Billable Models"
              hideLabel
              checked={props.state.policy.hideBillable}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ hideBillable: checked })}
            />
          </div>
          <div
            style={{
              display: "flex",
              "justify-content": "space-between",
              "align-items": "center",
              gap: "12px",
            }}
          >
            <div style={{ display: "flex", "flex-direction": "column", gap: "2px" }}>
              <strong style={{ "font-size": "13px" }}>Auto-Failover on HTTP 429</strong>
              <span style={{ "font-size": "12px", opacity: "0.75" }}>
                Switch to a healthy same-family $0 sibling when rate-limited.
              </span>
            </div>
            <props.ui.Switch
              label="Auto-Failover on HTTP 429"
              hideLabel
              checked={props.state.policy.autoFailoverOn429}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ autoFailoverOn429: checked })}
            />
          </div>
        </div>

        <div style={{ display: "flex", gap: "12px", "flex-wrap": "wrap", "font-size": "12px" }}>
          <div>
            <strong>Visible models:</strong> {props.state.visibleModels} / {props.state.totalModels}
          </div>
          <div>
            <strong>Default model:</strong> {formatDefaultModel(props.state)}
          </div>
          <div>
            <strong>Active cooldowns:</strong> {props.state.activeCooldowns.length}
          </div>
        </div>

        <Show when={props.lastError}>
          {(message) => <div role="alert">{message()}</div>}
        </Show>
      </div>
    </props.ui.Dialog>
  );
}
