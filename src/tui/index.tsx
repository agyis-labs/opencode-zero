/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui";
import { ZeroRpc } from "../rpc/contract.ts";
import type { CatalogEntry, ExplorerFacetTag } from "../shared/types.ts";
import {
  createZeroTuiController,
  FACET_TOGGLE_OPTIONS,
  formatModelPickerOption,
  formatStatusPill,
  ZERO_PANEL_NAME,
  ZERO_ROUTE_NAME,
  ZERO_SETUP_ROUTE_NAME,
  type PickerOption,
  type TuiContext,
  type ZeroTuiController,
} from "./controller.ts";
import { ExplorerView } from "./views/ExplorerView.tsx";
import { SetupWizardView } from "./views/SetupWizardView.tsx";

function filterPickerOptions(
  query: string,
  options: readonly PickerOption<CatalogEntry>[],
): readonly PickerOption<CatalogEntry>[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    return options;
  }
  return options.filter((opt) => {
    const entry = opt.value;
    const haystack = [
      opt.title,
      opt.description ?? "",
      opt.category ?? "",
      entry.familyID,
      entry.providerID,
      entry.modelID,
      entry.tier,
      ...entry.capabilities,
      ...entry.caveats,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}

async function openQuickModelPicker(
  ctx: TuiContext,
  controller: ZeroTuiController,
  initialSearch?: string,
): Promise<void> {
  await controller.refreshAll();
  if (initialSearch !== undefined && initialSearch.trim().length > 0) {
    controller.setSearch(initialSearch.trim());
  }

  const dialog = ctx.ui.dialog;
  if (dialog === undefined || typeof dialog.select !== "function") {
    if (dialog !== undefined && typeof dialog.show === "function") {
      dialog.show(() => <ExplorerView controller={controller} />);
      return;
    }
    controller.openExplorerMatrix();
    return;
  }

  const state = controller.state();
  const defaultKey =
    state.defaultModel !== undefined
      ? `${state.defaultModel.providerID}/${state.defaultModel.modelID}`
      : undefined;

  const entries: CatalogEntry[] = [];
  for (const group of controller.explorer().groups) {
    entries.push(...group.entries);
  }

  if (entries.length === 0) {
    if (typeof dialog.show === "function") {
      dialog.show(() => <ExplorerView controller={controller} />);
    } else {
      controller.openExplorerMatrix();
    }
    return;
  }

  const options = entries.map((entry) =>
    formatModelPickerOption(entry, entry.key === defaultKey),
  );
  const currentEntry = entries.find((entry) => entry.key === defaultKey);

  const selected = await dialog.select<CatalogEntry>({
    title: `OpenCode Zero — Quick Model Picker (${state.visibleModels}/${state.totalModels})`,
    placeholder: "Filter by family, provider, tier, context, or caveat...",
    options,
    ...(currentEntry !== undefined ? { current: currentEntry } : {}),
    search: filterPickerOptions,
    actions: [
      {
        bind: "ctrl+s",
        title: "Switch Current Session",
        selection: "required",
        onTrigger: (entry) => {
          dialog.clear();
          void controller.switchCurrentSession(entry);
        },
      },
      {
        bind: "ctrl+d",
        title: "Set Default for New Chats",
        selection: "required",
        onTrigger: (entry) => {
          void controller.setDefaultModel(entry);
        },
      },
      {
        bind: "ctrl+n",
        title: "Start New Chat with Model",
        selection: "required",
        onTrigger: (entry) => {
          dialog.clear();
          void controller.startNewChatWithModel(entry);
        },
      },
      {
        bind: "ctrl+e",
        title: "Open Explorer Matrix",
        selection: "none",
        onTrigger: () => {
          dialog.clear();
          controller.openExplorerMatrix();
        },
      },
      {
        bind: "ctrl+w",
        title: "Setup Wizard",
        selection: "none",
        onTrigger: () => {
          dialog.clear();
          controller.openSetupWizard();
        },
      },
    ],
  });

  if (selected !== undefined) {
    await controller.switchCurrentSession(selected);
  }
}

async function openFacetPicker(
  ctx: TuiContext,
  controller: ZeroTuiController,
): Promise<void> {
  const dialog = ctx.ui.dialog;
  if (dialog === undefined || typeof dialog.select !== "function") {
    return;
  }
  const active = new Set(controller.activeFacets());
  const selected = await dialog.select<ExplorerFacetTag>({
    title: "Toggle Explorer Facet Filter",
    options: FACET_TOGGLE_OPTIONS.map((tag) => ({
      title: `${active.has(tag) ? "[x]" : "[ ]"} ${tag}`,
      value: tag,
      description: active.has(tag) ? "Active facet (select to disable)" : "Inactive facet (select to enable)",
    })),
  });
  if (selected !== undefined) {
    controller.toggleFacet(selected);
  }
}

export default Plugin.define({
  id: "@agyis-labs/opencode-zero",
  setup(ctx) {
    const controller = createZeroTuiController(ctx);

    ctx.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "zero.picker",
          title: "Zero Quick Model Picker",
          description: "Open the $0-first quick model picker with session, default, and explorer actions",
          group: "Zero",
          bind: "alt+z",
          palette: true,
          suggested: true,
          slash: {
            name: "zero",
            arguments: true,
          },
          run: (input) => openQuickModelPicker(ctx, controller, input),
        },
        {
          id: "zero.open",
          title: "Open Zero Explorer Matrix",
          description: "Open the $0-first Explorer Matrix panel",
          group: "Zero",
          palette: true,
          slash: {
            name: "zero-explorer",
          },
          run: () => {
            controller.openExplorerMatrix();
          },
        },
        {
          id: "zero.setup",
          title: "Open Zero Setup Wizard",
          description: "Open the OpenCode Zero provider & policy setup wizard",
          group: "Zero",
          palette: true,
          slash: {
            name: "zero-setup",
          },
          run: () => {
            controller.openSetupWizard();
          },
        },
        {
          id: "zero.connect",
          title: "Connect $0 Provider",
          description: "Launch OpenCode provider connection flow (/connect) to add free providers",
          group: "Zero",
          palette: true,
          slash: {
            name: "zero-connect",
          },
          run: () => {
            controller.openProviderConnect();
          },
        },
        {
          id: "zero.toggle",
          title: "Toggle Zero $0 Filter",
          description: "Enable or disable the $0-first model catalog policy",
          group: "Zero",
          palette: true,
          slash: {
            name: "zero-toggle",
          },
          run: () => controller.togglePolicyFlag("enabled"),
        },
        {
          id: "zero.policy.ceiling",
          title: "Cycle Zero Price Ceiling",
          description: "Cycle between $0 only, <=$0.10, <=$0.25, and <=$0.50",
          group: "Zero",
          palette: true,
          run: () => controller.cyclePriceCeiling(),
        },
        {
          id: "zero.policy.require-tools",
          title: "Toggle Require Tools Policy",
          description: "Toggle requiring tool-calling support in the $0 catalog",
          group: "Zero",
          palette: true,
          run: () => controller.togglePolicyFlag("requireTools"),
        },
        {
          id: "zero.policy.promos",
          title: "Toggle Free Promotions Policy",
          description: "Include or exclude active 0-cost promotional models",
          group: "Zero",
          palette: true,
          run: () => controller.togglePolicyFlag("includeFreePromos"),
        },
        {
          id: "zero.policy.sandboxes",
          title: "Toggle Free Sandboxes Policy",
          description: "Include or exclude free sandbox providers",
          group: "Zero",
          palette: true,
          run: () => controller.togglePolicyFlag("includeFreeSandboxes"),
        },
        {
          id: "zero.policy.caveats",
          title: "Toggle Privacy Caveats Filter",
          description: "Hide or show providers with privacy/logging caveats",
          group: "Zero",
          palette: true,
          run: () => controller.togglePolicyFlag("hidePrivacyCaveats"),
        },
        {
          id: "zero.policy.offline",
          title: "Toggle Zero Offline Mode",
          description: "Disable remote registry sync and use bundled/cached metadata",
          group: "Zero",
          palette: true,
          run: () => controller.togglePolicyFlag("offlineMode"),
        },
        {
          id: "zero.policy.failover",
          title: "Toggle Auto-Failover on 429",
          description: "Toggle automatic same-family failover on rate-limit errors",
          group: "Zero",
          palette: true,
          run: () => controller.togglePolicyFlag("autoFailoverOn429"),
        },
        {
          id: "zero.explorer.group",
          title: "Cycle Explorer Grouping",
          description: "Cycle grouping axis: family, exact_model, provider, flat",
          group: "Zero",
          palette: true,
          run: () => {
            controller.cycleGroupBy();
          },
        },
        {
          id: "zero.explorer.sort",
          title: "Cycle Explorer Sorting",
          description: "Cycle sort axis: context, price, pool size, release, name, model ID",
          group: "Zero",
          palette: true,
          run: () => {
            controller.cycleSortBy();
          },
        },
        {
          id: "zero.explorer.facets",
          title: "Toggle Explorer Facets",
          description: "Toggle Explorer capability, context, and cost facet filters",
          group: "Zero",
          palette: true,
          run: () => openFacetPicker(ctx, controller),
        },
        {
          id: "zero.explorer.hidden",
          title: "Toggle Hidden Models in Explorer",
          description: "Show or hide policy-filtered models in the Explorer Matrix",
          group: "Zero",
          palette: true,
          run: () => {
            controller.toggleIncludeHidden();
          },
        },
        {
          id: "zero.cooldown.clear",
          title: "Clear Zero Provider Cooldowns",
          description: "Clear all active 429/503 provider cooldowns",
          group: "Zero",
          palette: true,
          slash: {
            name: "zero-clear-cooldowns",
          },
          run: () => controller.clearCooldown({ all: true }),
        },
        {
          id: "zero.registry.sync",
          title: "Sync Zero Community Registry",
          description: "Refresh provider and family metadata from the community registry",
          group: "Zero",
          palette: true,
          slash: {
            name: "zero-sync",
          },
          run: () => controller.syncRegistry(false),
        },
      ],
    }));

    const removeFooterSlot = ctx.ui.slot({
      append: "prompt.footer.status",
      render: () => <text>{formatStatusPill(controller.state(), controller.syncing())}</text>,
    });

    const removePanelSlot = ctx.ui.slot({
      append: "session.panel",
      render: (panel) => {
        if (panel.name !== ZERO_PANEL_NAME) {
          return null;
        }
        return <ExplorerView controller={controller} sessionID={panel.sessionID} />;
      },
    });

    const removeExplorerRoute = ctx.ui.router.register({
      name: ZERO_ROUTE_NAME,
      render: (input) => {
        if (input?.data?.view === "setup") {
          return <SetupWizardView controller={controller} onBack={controller.navigateBack} />;
        }
        return <ExplorerView controller={controller} onBack={controller.navigateBack} />;
      },
    });

    const removeSetupRoute = ctx.ui.router.register({
      name: ZERO_SETUP_ROUTE_NAME,
      render: () => <SetupWizardView controller={controller} onBack={controller.navigateBack} />,
    });

    const stopModelEvents =
      typeof ctx.data?.on === "function"
        ? ctx.data.on("model.updated", () => {
            void controller.refreshAll();
          })
        : () => undefined;

    const stopStateEvents = ctx.client.rpc(ZeroRpc).events.on("stateChanged", (event) => {
      controller.applyStateFromEvent(event.data.state);
    });

    const stopFailoverEvents = ctx.client.rpc(ZeroRpc).events.on("failoverTriggered", (event) => {
      const ev = event.data.event;
      ctx.ui.toast.show({
        title: "Zero 429 Failover",
        message: `${ev.fromProviderID}/${ev.fromModelID} -> ${ev.toProviderID}/${ev.toModelID}`,
        variant: "warning",
      });
      void controller.refreshState();
    });

    void controller.refreshAll();

    return () => {
      stopModelEvents();
      stopStateEvents();
      stopFailoverEvents();
      removeFooterSlot();
      removePanelSlot();
      removeExplorerRoute();
      removeSetupRoute();
    };
  },
});
