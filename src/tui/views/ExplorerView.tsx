/** @jsxImportSource @opentui/solid */
import type { CatalogEntry, CatalogGroup } from "../../shared/types.ts";
import {
  formatContextLimit,
  formatTierLabel,
  type ZeroTuiController,
} from "../controller.ts";

export interface ExplorerViewProps {
  readonly controller: ZeroTuiController;
  readonly sessionID?: string | undefined;
  readonly maxGroups?: number | undefined;
  readonly maxEntriesPerGroup?: number | undefined;
  readonly onBack?: (() => void) | undefined;
}

const DEFAULT_MAX_GROUPS = 6;
const DEFAULT_MAX_ENTRIES_PER_GROUP = 4;

export function formatEntryRow(entry: CatalogEntry, isDefault: boolean): string {
  const star = isDefault ? " ★" : "";
  const tier = formatTierLabel(entry.tier, entry.isFreePromotion);
  const ctx = formatContextLimit(entry.contextLimit);
  const cost =
    entry.effectiveCostPerMillion > 0
      ? `$${entry.effectiveCostPerMillion.toFixed(2)}/M`
      : "$0";
  const cooldown = entry.inCooldown ? " [COOLDOWN]" : "";
  const caveats =
    entry.caveats.length > 0 ? ` [${entry.caveats.join(",")}]` : "";
  return `  • ${entry.providerID}/${entry.modelID}${star} · ${tier} · ${ctx} · ${cost}${cooldown}${caveats}`;
}

export function formatGroupHeader(group: CatalogGroup): string {
  const bestCtx = formatContextLimit(group.bestContextLimit);
  const lowestCost =
    group.lowestEffectiveCost > 0
      ? `$${group.lowestEffectiveCost.toFixed(2)}/M`
      : "$0";
  return `${group.label} (${group.poolSize} route${group.poolSize === 1 ? "" : "s"} · best ${bestCtx} · min ${lowestCost})`;
}

export function ExplorerView(props: ExplorerViewProps) {
  if (props.onBack !== undefined) {
    props.controller.bindBackKeymap(props.onBack);
  }
  const current = props.controller.state();
  const explorer = props.controller.explorer();
  const maxGroups = props.maxGroups ?? DEFAULT_MAX_GROUPS;
  const maxEntriesPerGroup = props.maxEntriesPerGroup ?? DEFAULT_MAX_ENTRIES_PER_GROUP;
  const visibleGroups = explorer.groups.slice(0, maxGroups);
  const defaultKey =
    current.defaultModel !== undefined
      ? `${current.defaultModel.providerID}/${current.defaultModel.modelID}`
      : undefined;
  const facets = props.controller.activeFacets();
  const search = props.controller.search().trim();
  const lastError = props.controller.lastError();

  return (
    <box flexDirection="column" padding={1}>
      <text>OpenCode Zero ($0 Workspace)</text>
      <text>
        Policy: {current.policy.enabled ? "Enabled ($0-first)" : "Disabled"} · Ceiling:{" "}
        {current.policy.priceCeiling === "off"
          ? "$0 only"
          : `≤$${current.policy.priceCeiling}/M`}{" "}
        · 429 Failover: {current.policy.autoFailoverOn429 ? "ON" : "OFF"}
      </text>
      <text>
        Flags: Tools={current.policy.requireTools ? "ON" : "OFF"} · Promos=
        {current.policy.includeFreePromos ? "ON" : "OFF"} · Sandboxes=
        {current.policy.includeFreeSandboxes ? "ON" : "OFF"} · Caveats=
        {current.policy.hidePrivacyCaveats ? "HIDE" : "SHOW"} · Offline=
        {current.policy.offlineMode ? "ON" : "OFF"}
      </text>
      <text>
        Catalog: {current.visibleModels} visible / {current.totalModels} total (
        {explorer.matchedModels} matched)
      </text>
      <text>Default: {defaultKey ?? "none"}</text>
      <text>
        Registry: v{current.registryVersion} ({current.registrySource})
        {props.controller.syncing() ? " · syncing..." : ""}
      </text>
      <text>
        Matrix: Group={props.controller.groupBy()} · Sort={props.controller.sortBy()} · Facets=
        {facets.length > 0 ? facets.join(",") : "none"}
        {props.controller.includeHidden() ? " · +hidden" : ""}
      </text>
      {search.length > 0 ? <text>Search: {search}</text> : null}
      <text>
        Active cooldowns: {current.activeCooldowns.length}
        {current.recentFailovers.length > 0
          ? ` · Recent failovers: ${current.recentFailovers.length}`
          : ""}
      </text>
      {current.activeCooldowns.slice(0, 3).map((cd) => (
        <text>
          {"  "}! Cooldown {cd.key} ({cd.reason}, hits={cd.hitCount})
        </text>
      ))}
      {visibleGroups.length === 0 ? (
        <text>No models match current Explorer filters.</text>
      ) : (
        visibleGroups.map((group) => (
          <box flexDirection="column">
            <text>{formatGroupHeader(group)}</text>
            {group.entries.slice(0, maxEntriesPerGroup).map((entry) => (
              <text>{formatEntryRow(entry, defaultKey === entry.key)}</text>
            ))}
          </box>
        ))
      )}
      {lastError !== undefined ? <text>Error: {lastError}</text> : null}
      {props.onBack !== undefined ? <text>Esc: Back</text> : null}
    </box>
  );
}
