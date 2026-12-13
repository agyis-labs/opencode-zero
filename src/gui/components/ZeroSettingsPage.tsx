import { Show } from "solid-js";
import type { SettingEntry } from "@opencode/plugin/gui";
import type { ZeroPolicyPatch } from "../../rpc/contract.ts";
import type { ZeroState } from "../../shared/types.ts";
import {
  GROUP_BY_OPTIONS,
  PRICE_CEILING_OPTIONS,
  SORT_BY_OPTIONS,
  type GuiUi,
} from "../types.ts";

export const ZERO_SETTINGS_ENTRIES: readonly SettingEntry[] = [
  {
    id: "zero",
    title: "Zero",
    description: "$0-first open-model workspace settings",
    keywords: "zero free open models failover sandbox promo",
  },
  {
    id: "zero.enabled",
    title: "Strict $0 Guard",
    description: "Enable or disable the $0-first catalog filter",
  },
  {
    id: "zero.hideBillable",
    title: "Hide Billable Models",
    description: "Hide paid models and billable routers unless under price ceiling",
  },
  {
    id: "zero.requireTools",
    title: "Tools Required",
    description: "Hide models that do not support tool/function calling",
  },
  {
    id: "zero.includeFreeSandboxes",
    title: "Include Free Sandboxes",
    description: "Include rate-limited free developer sandbox endpoints",
  },
  {
    id: "zero.includePlanIncluded",
    title: "Include Plan-Included Models",
    description: "Include models bundled with existing subscription quotas",
  },
  {
    id: "zero.includeUnbilled",
    title: "Include Unbilled / Local Models",
    description: "Include local runtimes and unbilled endpoints",
  },
  {
    id: "zero.includeFreePromos",
    title: "Include Free Promotions",
    description: "Include active $0 promotional models (factor === 0)",
  },
  {
    id: "zero.hideBrokenTraps",
    title: "Hide Broken Traps",
    description: "Hide web-only, CLI-only 403, and broken provider traps",
  },
  {
    id: "zero.hideDiscontinued",
    title: "Hide Discontinued Traps",
    description: "Hide providers whose free tiers were discontinued",
  },
  {
    id: "zero.hidePrivacyCaveats",
    title: "Hide Privacy & Policy Caveats",
    description: "Hide endpoints that log prompts or restrict commercial use",
  },
  {
    id: "zero.priceCeiling",
    title: "Ultra-Cheap Price Ceiling",
    description: "Optional max $/1M token ceiling (off, 0.10, 0.25, 0.50)",
  },
  {
    id: "zero.autoFailover",
    title: "Auto-Failover on 429",
    description: "Automatically switch to a healthy same-family sibling on rate limit",
  },
  {
    id: "zero.offlineMode",
    title: "Offline Mode",
    description: "Skip remote registry fetches and rely on cached/embedded seed data",
  },
];

export interface ZeroSettingsPageProps {
  readonly ui: GuiUi;
  readonly state: ZeroState;
  readonly busy: boolean;
  readonly lastError?: string | undefined;
  readonly onUpdatePolicy: (patch: ZeroPolicyPatch) => void;
  readonly onSyncRegistry: () => void;
}

export function ZeroSettingsPage(props: ZeroSettingsPageProps) {
  return (
    <props.ui.SettingsLayout
      title="Zero"
      description="Configure $0-first model visibility, safety traps, price ceilings, 429 failover, and registry sync."
      actions={
        <props.ui.Button
          variant="neutral"
          busy={props.busy}
          onClick={() => props.onSyncRegistry()}
        >
          Sync Registry Now
        </props.ui.Button>
      }
    >
      <div data-testid="zero-settings-page" style={{ display: "flex", "flex-direction": "column", gap: "12px" }}>
        <Show when={props.lastError}>
          {(message) => <div role="alert">{message()}</div>}
        </Show>

        <props.ui.SettingsSection title="Zero-Bill Guard">
          <props.ui.SettingsRow
            id="zero.enabled"
            title="Enable Zero-Bill Policy"
            description="Activate the $0-first workspace filter across model pickers."
          >
            <props.ui.Switch
              label="Enable Zero-Bill Policy"
              hideLabel
              checked={props.state.policy.enabled}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ enabled: checked })}
            />
          </props.ui.SettingsRow>
          <props.ui.SettingsRow
            id="zero.hideBillable"
            title="Strict $0 (Hide Billable Models)"
            description="Hide paid models and billable routers unless within the price ceiling."
          >
            <props.ui.Switch
              label="Strict $0 (Hide Billable Models)"
              hideLabel
              checked={props.state.policy.hideBillable}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ hideBillable: checked })}
            />
          </props.ui.SettingsRow>
          <props.ui.SettingsRow
            id="zero.requireTools"
            title="Tools Required"
            description="Hide models that lack tool calling support for agentic coding."
          >
            <props.ui.Switch
              label="Tools Required"
              hideLabel
              checked={props.state.policy.requireTools}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ requireTools: checked })}
            />
          </props.ui.SettingsRow>
          <props.ui.SettingsRow
            id="zero.priceCeiling"
            title="Ultra-Cheap Price Ceiling"
            description="Optional maximum $/1M token ceiling for low-cost models."
          >
            <props.ui.Select
              label="Ultra-Cheap Price Ceiling"
              options={PRICE_CEILING_OPTIONS}
              value={props.state.policy.priceCeiling}
              disabled={props.busy}
              onChange={(value) => props.onUpdatePolicy({ priceCeiling: value })}
            />
          </props.ui.SettingsRow>
        </props.ui.SettingsSection>

        <props.ui.SettingsSection title="Model Tiers & Safety Traps">
          <props.ui.SettingsRow
            id="zero.includeFreeSandboxes"
            title="Include Free Sandboxes"
            description="Show rate-limited free sandbox providers alongside free routers."
          >
            <props.ui.Switch
              label="Include Free Sandboxes"
              hideLabel
              checked={props.state.policy.includeFreeSandboxes}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ includeFreeSandboxes: checked })}
            />
          </props.ui.SettingsRow>
          <props.ui.SettingsRow
            id="zero.includePlanIncluded"
            title="Include Plan-Included"
            description="Show models covered by an active subscription quota."
          >
            <props.ui.Switch
              label="Include Plan-Included"
              hideLabel
              checked={props.state.policy.includePlanIncluded}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ includePlanIncluded: checked })}
            />
          </props.ui.SettingsRow>
          <props.ui.SettingsRow
            id="zero.includeUnbilled"
            title="Include Unbilled / Local"
            description="Show local or unbilled inference endpoints."
          >
            <props.ui.Switch
              label="Include Unbilled / Local"
              hideLabel
              checked={props.state.policy.includeUnbilled}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ includeUnbilled: checked })}
            />
          </props.ui.SettingsRow>
          <props.ui.SettingsRow
            id="zero.includeFreePromos"
            title="Include Free Promotions"
            description="Show models marked with active $0 promotions."
          >
            <props.ui.Switch
              label="Include Free Promotions"
              hideLabel
              checked={props.state.policy.includeFreePromos}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ includeFreePromos: checked })}
            />
          </props.ui.SettingsRow>
          <props.ui.SettingsRow
            id="zero.hideBrokenTraps"
            title="Hide Broken Traps"
            description="Hide web-only, CLI-only 403, and broken provider endpoints."
          >
            <props.ui.Switch
              label="Hide Broken Traps"
              hideLabel
              checked={props.state.policy.hideBrokenTraps}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ hideBrokenTraps: checked })}
            />
          </props.ui.SettingsRow>
          <props.ui.SettingsRow
            id="zero.hideDiscontinued"
            title="Hide Discontinued Traps"
            description="Hide providers whose free tiers have been discontinued."
          >
            <props.ui.Switch
              label="Hide Discontinued Traps"
              hideLabel
              checked={props.state.policy.hideDiscontinued}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ hideDiscontinued: checked })}
            />
          </props.ui.SettingsRow>
          <props.ui.SettingsRow
            id="zero.hidePrivacyCaveats"
            title="Hide Privacy & Policy Caveats"
            description="Hide endpoints flagged for prompt logging or restrictive terms."
          >
            <props.ui.Switch
              label="Hide Privacy & Policy Caveats"
              hideLabel
              checked={props.state.policy.hidePrivacyCaveats}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ hidePrivacyCaveats: checked })}
            />
          </props.ui.SettingsRow>
        </props.ui.SettingsSection>

        <props.ui.SettingsSection title="Failover, Offline & Catalog">
          <props.ui.SettingsRow
            id="zero.autoFailover"
            title="Auto-Failover on HTTP 429"
            description="Switch to a healthy same-family $0 sibling on rate limit."
          >
            <props.ui.Switch
              label="Auto-Failover on HTTP 429"
              hideLabel
              checked={props.state.policy.autoFailoverOn429}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ autoFailoverOn429: checked })}
            />
          </props.ui.SettingsRow>
          <props.ui.SettingsRow
            id="zero.offlineMode"
            title="Offline Mode"
            description="Disable remote registry sync and use cached or embedded seed data only."
          >
            <props.ui.Switch
              label="Offline Mode"
              hideLabel
              checked={props.state.policy.offlineMode}
              disabled={props.busy}
              onChange={(checked) => props.onUpdatePolicy({ offlineMode: checked })}
            />
          </props.ui.SettingsRow>
          <props.ui.SettingsRow
            title="Group Models By"
            description="Organize models by canonical family, exact model, provider, or flat."
          >
            <props.ui.Select
              label="Group Models By"
              options={GROUP_BY_OPTIONS}
              value={props.state.policy.groupBy}
              disabled={props.busy}
              onChange={(value) => props.onUpdatePolicy({ groupBy: value })}
            />
          </props.ui.SettingsRow>
          <props.ui.SettingsRow
            title="Sort Models By"
            description="Default ordering for catalog groups and entries."
          >
            <props.ui.Select
              label="Sort Models By"
              options={SORT_BY_OPTIONS}
              value={props.state.policy.sortBy}
              disabled={props.busy}
              onChange={(value) => props.onUpdatePolicy({ sortBy: value })}
            />
          </props.ui.SettingsRow>
        </props.ui.SettingsSection>
      </div>
    </props.ui.SettingsLayout>
  );
}
