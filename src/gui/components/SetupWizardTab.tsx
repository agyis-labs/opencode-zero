import { createMemo, createSignal, For, Show } from "solid-js";
import type { ProviderMeta } from "../../shared/types.ts";
import {
  formatCaveatLabel,
  formatProviderCategoryLabel,
  isTrapProvider,
  type GuiUi,
} from "../types.ts";

export type WizardFilter = "recommended" | "all" | "sandboxes" | "traps";

export interface SetupWizardTabProps {
  readonly ui: GuiUi;
  readonly providers: readonly ProviderMeta[];
  readonly onOpenDocs: (url: string) => void;
}

const FILTER_OPTIONS: ReadonlyArray<{ readonly id: WizardFilter; readonly label: string }> = [
  { id: "recommended", label: "Beginner $0" },
  { id: "sandboxes", label: "Sandboxes" },
  { id: "traps", label: "Traps & Warnings" },
  { id: "all", label: "All Providers" },
];

export function SetupWizardTab(props: SetupWizardTabProps) {
  const [filter, setFilter] = createSignal<WizardFilter>("recommended");

  const filteredProviders = createMemo(() => {
    const mode = filter();
    return props.providers.filter((provider) => {
      switch (mode) {
        case "recommended":
          return provider.zeroEligible && !isTrapProvider(provider);
        case "sandboxes":
          return provider.category === "free_sandbox";
        case "traps":
          return isTrapProvider(provider) || provider.billableRisk;
        case "all":
          return true;
      }
    });
  });

  return (
    <div
      data-testid="zero-wizard-tab"
      role="tabpanel"
      style={{ display: "flex", "flex-direction": "column", gap: "10px" }}
    >
      <div style={{ "font-size": "12px" }}>
        Connect free-tier providers with zero-card risk. Watch regional caveats, sandbox quotas,
        and discontinued or web-only traps.
      </div>

      <div style={{ display: "flex", gap: "4px", "flex-wrap": "wrap" }}>
        <For each={FILTER_OPTIONS}>
          {(opt) => (
            <button
              type="button"
              data-testid={`zero-wizard-filter-${opt.id}`}
              aria-pressed={filter() === opt.id}
              onClick={() => setFilter(opt.id)}
              style={{
                padding: "3px 7px",
                "font-size": "12px",
                "border-radius": "4px",
                border: "1px solid currentColor",
                "font-weight": filter() === opt.id ? "700" : "400",
              }}
            >
              {opt.label}
            </button>
          )}
        </For>
      </div>

      <Show
        when={filteredProviders().length > 0}
        fallback={
          <div data-testid="zero-wizard-empty" style={{ "font-size": "12px" }}>
            No providers listed for this category yet.
          </div>
        }
      >
        <div style={{ display: "flex", "flex-direction": "column", gap: "8px" }}>
          <For each={filteredProviders()}>
            {(provider) => {
              const trap = () => isTrapProvider(provider);
              const sandbox = () => provider.category === "free_sandbox";
              const hasRegionalCaveat = () =>
                provider.caveats.includes("regional_restriction");

              return (
                <article
                  data-testid={`zero-provider-card-${provider.id}`}
                  style={{
                    border: "1px solid currentColor",
                    "border-radius": "6px",
                    padding: "8px",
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
                    <strong>{provider.name}</strong>
                    <span style={{ "font-size": "11px" }}>
                      {formatProviderCategoryLabel(provider.category)}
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
                    <Show when={provider.zeroEligible && !trap()}>
                      <span data-testid="zero-provider-eligible">$0 Eligible</span>
                    </Show>
                    <Show when={sandbox()}>
                      <span data-testid="zero-provider-sandbox">Free Sandbox</span>
                    </Show>
                    <Show when={trap()}>
                      <span data-testid="zero-provider-trap">
                        Trap: {provider.status}
                      </span>
                    </Show>
                    <Show when={provider.billableRisk}>
                      <span data-testid="zero-provider-billable-risk">Billable Risk</span>
                    </Show>
                    <Show when={hasRegionalCaveat()}>
                      <span data-testid="zero-provider-regional">Regional Caveat</span>
                    </Show>
                    <For each={provider.caveats}>
                      {(caveat) => (
                        <span data-testid="zero-provider-caveat">
                          {formatCaveatLabel(caveat)}
                        </span>
                      )}
                    </For>
                  </div>

                  <Show when={provider.quotaSummary}>
                    {(quota) => <div style={{ "font-size": "11px" }}>Quota: {quota()}</div>}
                  </Show>

                  <div style={{ "font-size": "12px" }}>{provider.notes}</div>

                  <Show when={provider.docsUrl}>
                    {(url) => (
                      <div style={{ display: "flex", gap: "8px", "align-items": "center" }}>
                        <props.ui.Button
                          size="small"
                          variant="neutral"
                          onClick={() => props.onOpenDocs(url())}
                        >
                          Signup / Docs
                        </props.ui.Button>
                        <a
                          href={url()}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ "font-size": "11px" }}
                        >
                          {url()}
                        </a>
                      </div>
                    )}
                  </Show>
                </article>
              );
            }}
          </For>
        </div>
      </Show>
    </div>
  );
}
