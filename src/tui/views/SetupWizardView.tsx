/** @jsxImportSource @opentui/solid */
import type { ProviderMeta } from "../../shared/types.ts";
import type { ZeroTuiController } from "../controller.ts";

export interface SetupWizardViewProps {
  readonly controller: ZeroTuiController;
}

export function summarizeProviders(providers: readonly ProviderMeta[]): {
  readonly zeroEligible: readonly ProviderMeta[];
  readonly billableOrTraps: readonly ProviderMeta[];
} {
  const zeroEligible: ProviderMeta[] = [];
  const billableOrTraps: ProviderMeta[] = [];
  for (const provider of providers) {
    if (provider.zeroEligible && !provider.billableRisk) {
      zeroEligible.push(provider);
    } else {
      billableOrTraps.push(provider);
    }
  }
  return { zeroEligible, billableOrTraps };
}

export function SetupWizardView(props: SetupWizardViewProps) {
  const current = props.controller.state();
  const summary = summarizeProviders(props.controller.providers());
  const lastError = props.controller.lastError();

  return (
    <box flexDirection="column" padding={1}>
      <text>OpenCode Zero — Setup Wizard ($0-First Workspace)</text>
      <text>
        1. Registry: v{current.registryVersion} ({current.registrySource}) · Offline:{" "}
        {current.policy.offlineMode ? "ON" : "OFF"}
        {props.controller.syncing() ? " · syncing..." : ""}
      </text>
      <text>
        2. Provider Pool: {summary.zeroEligible.length} zero-eligible ·{" "}
        {summary.billableOrTraps.length} billable/trap guarded
      </text>
      {summary.zeroEligible.slice(0, 5).map((provider) => (
        <text>
          {"  "}+ {provider.name} ({provider.category})
          {provider.quotaSummary !== undefined ? ` · ${provider.quotaSummary}` : ""}
        </text>
      ))}
      <text>
        3. Policy: Enabled={current.policy.enabled ? "ON" : "OFF"} · HideBillable=
        {current.policy.hideBillable ? "ON" : "OFF"} · RequireTools=
        {current.policy.requireTools ? "ON" : "OFF"} · Ceiling={current.policy.priceCeiling}
      </text>
      <text>
        {"   "}Promos={current.policy.includeFreePromos ? "ON" : "OFF"} · Sandboxes=
        {current.policy.includeFreeSandboxes ? "ON" : "OFF"} · PlanIncluded=
        {current.policy.includePlanIncluded ? "ON" : "OFF"} · Auto429=
        {current.policy.autoFailoverOn429 ? "ON" : "OFF"}
      </text>
      <text>
        4. Commands: /zero (Quick Picker) · /zero-explorer (Matrix) · /zero-setup (Wizard) · /zero-sync (Sync)
      </text>
      {lastError !== undefined ? <text>Error: {lastError}</text> : null}
    </box>
  );
}
