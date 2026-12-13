import { createMemo, For, Show } from "solid-js";
import { exploreCatalog } from "../../shared/explorer.ts";
import type {
  CatalogEntry,
  ExplorerFacets,
  GroupByAxis,
  ProviderMeta,
  SortAxis,
} from "../../shared/types.ts";
import {
  EXPLORER_FACET_SPECS,
  formatCaveatLabel,
  formatContextWindow,
  formatEffectiveCost,
  formatTierLabel,
  GROUP_BY_OPTIONS,
  SORT_BY_OPTIONS,
  type GuiUi,
} from "../types.ts";

export interface ExplorerTabProps {
  readonly ui: GuiUi;
  readonly entries: readonly CatalogEntry[];
  readonly providers: readonly ProviderMeta[];
  readonly search: string;
  readonly groupBy: GroupByAxis;
  readonly sortBy: SortAxis;
  readonly facets: ExplorerFacets;
  readonly busy: boolean;
  readonly onSearchChange: (value: string) => void;
  readonly onGroupByChange: (value: GroupByAxis) => void;
  readonly onSortByChange: (value: SortAxis) => void;
  readonly onToggleFacet: (key: keyof ExplorerFacets) => void;
  readonly onUseModel: (entry: CatalogEntry) => void;
  readonly onSetDefault: (entry: CatalogEntry) => void;
  readonly onStartChat: (entry: CatalogEntry) => void;
}

export function ExplorerTab(props: ExplorerTabProps) {
  const result = createMemo(() =>
    exploreCatalog(props.entries, {
      search: props.search,
      groupBy: props.groupBy,
      sortBy: props.sortBy,
      facets: props.facets,
      providers: props.providers,
    }),
  );

  return (
    <div
      data-testid="zero-explorer-tab"
      role="tabpanel"
      style={{ display: "flex", "flex-direction": "column", gap: "10px" }}
    >
      <input
        data-testid="zero-explorer-search"
        type="search"
        aria-label="Search models"
        placeholder="Search models, families, providers..."
        value={props.search}
        onInput={(event) => props.onSearchChange(event.currentTarget.value)}
        style={{
          padding: "6px 8px",
          border: "1px solid currentColor",
          "border-radius": "4px",
        }}
      />

      <div style={{ display: "flex", gap: "8px", "flex-wrap": "wrap" }}>
        <props.ui.Select
          label="Group by"
          options={GROUP_BY_OPTIONS}
          value={props.groupBy}
          disabled={props.busy}
          onChange={(value) => props.onGroupByChange(value)}
        />
        <props.ui.Select
          label="Sort by"
          options={SORT_BY_OPTIONS}
          value={props.sortBy}
          disabled={props.busy}
          onChange={(value) => props.onSortByChange(value)}
        />
      </div>

      <div
        data-testid="zero-explorer-facets"
        style={{ display: "flex", gap: "4px", "flex-wrap": "wrap" }}
      >
        <For each={EXPLORER_FACET_SPECS}>
          {(spec) => {
            const active = () => props.facets[spec.key] === true;
            return (
              <button
                type="button"
                data-testid={`zero-facet-${spec.key}`}
                aria-pressed={active()}
                onClick={() => props.onToggleFacet(spec.key)}
                style={{
                  padding: "3px 7px",
                  "font-size": "12px",
                  "border-radius": "4px",
                  border: "1px solid currentColor",
                  "font-weight": active() ? "700" : "400",
                }}
              >
                {spec.label}
              </button>
            );
          }}
        </For>
      </div>

      <div data-testid="zero-explorer-count" style={{ "font-size": "12px" }}>
        Showing {result().matchedModels} matching ({result().visibleModels} visible /{" "}
        {result().totalModels} total)
      </div>

      <Show
        when={result().groups.length > 0}
        fallback={
          <div data-testid="zero-explorer-empty" style={{ "font-size": "12px" }}>
            No models match the active Zero policy and facet filters.
          </div>
        }
      >
        <div
          data-testid="zero-explorer-groups"
          style={{ display: "flex", "flex-direction": "column", gap: "10px" }}
        >
          <For each={result().groups}>
            {(group) => (
              <section
                data-testid={`zero-group-${group.id}`}
                style={{
                  border: "1px solid currentColor",
                  "border-radius": "6px",
                  padding: "8px",
                  display: "flex",
                  "flex-direction": "column",
                  gap: "6px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    "justify-content": "space-between",
                    "align-items": "center",
                    gap: "6px",
                  }}
                >
                  <strong>{group.label}</strong>
                  <span style={{ "font-size": "11px" }}>
                    Pool {group.poolSize} · {formatContextWindow(group.bestContextLimit)} ·{" "}
                    {formatEffectiveCost(group.lowestEffectiveCost)}
                  </span>
                </div>

                <For each={group.entries}>
                  {(entry) => (
                    <article
                      data-testid={`zero-model-card-${entry.key}`}
                      style={{
                        padding: "6px",
                        "border-top": "1px solid currentColor",
                        display: "flex",
                        "flex-direction": "column",
                        gap: "4px",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          "justify-content": "space-between",
                          "align-items": "center",
                          gap: "6px",
                        }}
                      >
                        <span>
                          <strong>{entry.name}</strong> ({entry.providerID}/{entry.modelID})
                        </span>
                        <span data-testid="zero-badge-tier" style={{ "font-size": "11px" }}>
                          {formatTierLabel(entry.tier)}
                        </span>
                      </div>

                      <div
                        style={{
                          display: "flex",
                          gap: "6px",
                          "flex-wrap": "wrap",
                          "font-size": "11px",
                        }}
                      >
                        <span data-testid="zero-badge-context">
                          Ctx {formatContextWindow(entry.contextLimit)}
                        </span>
                        <span data-testid="zero-badge-cost">
                          {formatEffectiveCost(entry.effectiveCostPerMillion)}
                        </span>
                        <Show when={entry.providerCategory === "free_sandbox"}>
                          <span data-testid="zero-badge-sandbox">Sandbox</span>
                        </Show>
                        <Show when={entry.inCooldown}>
                          <span data-testid="zero-badge-cooldown">Cooldown</span>
                        </Show>
                        <For each={entry.capabilities}>
                          {(cap) => <span data-testid="zero-badge-cap">{cap}</span>}
                        </For>
                        <For each={entry.caveats}>
                          {(caveat) => (
                            <span data-testid="zero-badge-caveat">
                              {formatCaveatLabel(caveat)}
                            </span>
                          )}
                        </For>
                      </div>

                      <div style={{ display: "flex", gap: "6px", "flex-wrap": "wrap" }}>
                        <props.ui.Button
                          size="small"
                          variant="contrast"
                          disabled={props.busy}
                          onClick={() => props.onUseModel(entry)}
                        >
                          Use Model
                        </props.ui.Button>
                        <props.ui.Button
                          size="small"
                          variant="neutral"
                          disabled={props.busy}
                          onClick={() => props.onSetDefault(entry)}
                        >
                          Set Default
                        </props.ui.Button>
                        <props.ui.Button
                          size="small"
                          variant="neutral"
                          disabled={props.busy}
                          onClick={() => props.onStartChat(entry)}
                        >
                          New Chat
                        </props.ui.Button>
                      </div>
                    </article>
                  )}
                </For>
              </section>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
