import { For, Show } from "solid-js";
import type {
  CatalogEntry,
  ExplorerFacets,
  GroupByAxis,
  ProviderMeta,
  SortAxis,
  ZeroDefaultModel,
  ZeroState,
} from "../../shared/types.ts";
import { formatDefaultModel, type GuiUi, type SidePanelTabId } from "../types.ts";
import { ExplorerTab } from "./ExplorerTab.tsx";
import { PoolsHealthTab } from "./PoolsHealthTab.tsx";
import { SetupWizardTab } from "./SetupWizardTab.tsx";

export interface ZeroSidePanelProps {
  readonly ui: GuiUi;
  readonly state: ZeroState;
  readonly entries: readonly CatalogEntry[];
  readonly providers: readonly ProviderMeta[];
  readonly activeModel?: ZeroDefaultModel | undefined;
  readonly activeTab: SidePanelTabId;
  readonly search: string;
  readonly groupBy: GroupByAxis;
  readonly sortBy: SortAxis;
  readonly facets: ExplorerFacets;
  readonly busy: boolean;
  readonly lastError?: string | undefined;
  readonly onSelectTab: (tab: SidePanelTabId) => void;
  readonly onOpenDialog: () => void;
  readonly onSearchChange: (value: string) => void;
  readonly onGroupByChange: (value: GroupByAxis) => void;
  readonly onSortByChange: (value: SortAxis) => void;
  readonly onToggleFacet: (key: keyof ExplorerFacets) => void;
  readonly onUseModel: (entry: CatalogEntry) => void;
  readonly onSetDefault: (entry: CatalogEntry) => void;
  readonly onStartChat: (entry: CatalogEntry) => void;
  readonly onClearCooldown: (key: string) => void;
  readonly onClearAllCooldowns: () => void;
  readonly onFailoverNext: (target: {
    readonly fromProviderID: string;
    readonly fromModelID: string;
  }) => void;
  readonly onOpenDocs: (url: string) => void;
  readonly onConnectProvider?: ((provider: ProviderMeta) => void) | undefined;
  readonly onCopySetup?: ((provider: ProviderMeta) => void) | undefined;
}

const PANEL_TABS: ReadonlyArray<{ readonly id: SidePanelTabId; readonly label: string }> = [
  { id: "explorer", label: "Explorer" },
  { id: "pools", label: "Pools & Health" },
  { id: "wizard", label: "Setup Wizard" },
];

export function ZeroSidePanel(props: ZeroSidePanelProps) {
  return (
    <div
      data-testid="zero-side-panel"
      style={{ padding: "12px", display: "flex", "flex-direction": "column", gap: "10px" }}
    >
      <div
        style={{
          display: "flex",
          "justify-content": "space-between",
          "align-items": "center",
          gap: "8px",
        }}
      >
        <strong>OpenCode Zero</strong>
        <props.ui.Button size="small" variant="neutral" onClick={() => props.onOpenDialog()}>
          /zero
        </props.ui.Button>
      </div>

      <div style={{ display: "flex", "flex-direction": "column", gap: "2px", "font-size": "12px" }}>
        <div>Mode: {props.state.policy.enabled ? "$0 Guard Active" : "Policy Off"}</div>
        <div>
          Models: {props.state.visibleModels} visible / {props.state.totalModels} total
        </div>
        <div>Default: {formatDefaultModel(props.state)}</div>
        <div>
          Registry: v{props.state.registryVersion} ({props.state.registrySource})
        </div>
      </div>

      <Show when={props.state.activeCooldowns.length > 0}>
        <div data-testid="zero-panel-cooldown-summary" style={{ "font-size": "12px" }}>
          <strong>Active Cooldowns ({props.state.activeCooldowns.length})</strong>
        </div>
      </Show>

      <div role="tablist" style={{ display: "flex", gap: "4px", "flex-wrap": "wrap" }}>
        <For each={PANEL_TABS}>
          {(tab) => (
            <button
              type="button"
              role="tab"
              data-testid={`zero-tab-${tab.id}`}
              aria-selected={props.activeTab === tab.id}
              onClick={() => props.onSelectTab(tab.id)}
              style={{
                padding: "4px 8px",
                "border-radius": "4px",
                border: "1px solid currentColor",
                "font-weight": props.activeTab === tab.id ? "700" : "400",
              }}
            >
              {tab.label}
            </button>
          )}
        </For>
      </div>

      <Show when={props.lastError}>
        {(message) => <div role="alert">{message()}</div>}
      </Show>

      <Show when={props.activeTab === "explorer"}>
        <ExplorerTab
          ui={props.ui}
          entries={props.entries}
          providers={props.providers}
          search={props.search}
          groupBy={props.groupBy}
          sortBy={props.sortBy}
          facets={props.facets}
          busy={props.busy}
          onSearchChange={props.onSearchChange}
          onGroupByChange={props.onGroupByChange}
          onSortByChange={props.onSortByChange}
          onToggleFacet={props.onToggleFacet}
          onUseModel={props.onUseModel}
          onSetDefault={props.onSetDefault}
          onStartChat={props.onStartChat}
        />
      </Show>

      <Show when={props.activeTab === "pools"}>
        <PoolsHealthTab
          ui={props.ui}
          state={props.state}
          activeModel={props.activeModel}
          busy={props.busy}
          onClearCooldown={props.onClearCooldown}
          onClearAllCooldowns={props.onClearAllCooldowns}
          onFailoverNext={props.onFailoverNext}
        />
      </Show>

      <Show when={props.activeTab === "wizard"}>
        <SetupWizardTab
          ui={props.ui}
          providers={props.providers}
          onOpenDocs={props.onOpenDocs}
          onConnectProvider={props.onConnectProvider}
          onCopySetup={props.onCopySetup}
        />
      </Show>
    </div>
  );
}
