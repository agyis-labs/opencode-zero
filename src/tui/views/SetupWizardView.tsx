/** @jsxImportSource @opentui/solid */
import type { ProviderMeta } from "../../shared/types.ts";
import type { ZeroTuiController } from "../controller.ts";

export interface SetupWizardViewProps {
  readonly controller: ZeroTuiController;
  readonly onBack?: (() => void) | undefined;
}

export function summarizeProviders(providers: readonly ProviderMeta[]): {
  readonly zeroEligible: readonly ProviderMeta[];
  readonly billableOrTraps: readonly ProviderMeta[];
  readonly connected: readonly ProviderMeta[];
  readonly unconfiguredZero: readonly ProviderMeta[];
} {
  const zeroEligible: ProviderMeta[] = [];
  const billableOrTraps: ProviderMeta[] = [];
  const connected: ProviderMeta[] = [];
  const unconfiguredZero: ProviderMeta[] = [];
  for (const provider of providers) {
    const isTrap =
      provider.category === "broken_trap" ||
      provider.category === "discontinued_trap" ||
      provider.status === "broken" ||
      provider.status === "discontinued";
    if (provider.zeroEligible && !provider.billableRisk && !isTrap) {
      zeroEligible.push(provider);
      if (provider.configured === true) {
        connected.push(provider);
      } else {
        unconfiguredZero.push(provider);
      }
    } else {
      billableOrTraps.push(provider);
    }
  }
  return { zeroEligible, billableOrTraps, connected, unconfiguredZero };
}

function formatRecommendedLine(provider: ProviderMeta): string {
  const parts = [`+ ${provider.name} (${provider.category})`];
  if (provider.opencodeProviderId !== undefined) {
    parts.push(`/connect:${provider.opencodeProviderId}`);
  }
  if (provider.envVars !== undefined && provider.envVars.length > 0) {
    parts.push(provider.envVars[0] ?? "");
  } else if (provider.quotaSummary !== undefined) {
    parts.push(provider.quotaSummary);
  }
  return `  ${parts.filter((part) => part.length > 0).join(" · ")}`;
}

export function SetupWizardView(props: SetupWizardViewProps) {
  props.controller.bindSetupKeymap(props.onBack ?? props.controller.navigateBack);
  const current = props.controller.state();
  const summary = summarizeProviders(props.controller.providers());
  const lastError = props.controller.lastError();
  const recommended =
    summary.unconfiguredZero.length > 0 ? summary.unconfiguredZero : summary.zeroEligible;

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
        {summary.billableOrTraps.length} billable/trap guarded · Connected:{" "}
        {summary.connected.length} · Not Connected: {summary.unconfiguredZero.length}
      </text>
      {summary.connected.slice(0, 3).map((provider) => (
        <text>
          {"  "}✓ {provider.name} ({provider.visibleModelCount ?? 0}/
          {provider.totalModelCount ?? 0} models)
        </text>
      ))}
      {recommended.slice(0, 4).map((provider) => (
        <text>{formatRecommendedLine(provider)}</text>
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
        4. Commands: /zero · /zero-explorer · /zero-setup · /zero-connect · /zero-sync
      </text>
      {lastError !== undefined ? <text>Error: {lastError}</text> : null}
      <text>c: Connect Provider (/connect) · Esc: Back</text>
    </box>
  );
}
