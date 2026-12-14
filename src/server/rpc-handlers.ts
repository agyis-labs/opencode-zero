import type { Plugin, Rpc } from "@opencode/plugin";
import { ZeroRpc, type ZeroRpcDefinition } from "../rpc/contract.ts";
import { buildCatalogKey } from "../shared/catalog.ts";
import { exploreCatalog } from "../shared/explorer.ts";
import type { CatalogEntry, FailoverEvent, ProviderMeta, ZeroState } from "../shared/types.ts";
import type { FailoverEngine } from "./failover.ts";
import type { PolicyStore } from "./policy-store.ts";
import type { RegistrySyncManager } from "./registry-sync.ts";

type SessionSwitchModelInput = Parameters<Plugin.Context["session"]["switchModel"]>[0];

export type ZeroRpcHandlers = {
  readonly [Name in keyof ZeroRpcDefinition["methods"]]: (
    input: Rpc.Output<ZeroRpcDefinition["methods"][Name]["input"]>,
    context: {
      readonly signal: AbortSignal;
      readonly error: Rpc.ErrorFactory<ZeroRpcDefinition["methods"][Name]>;
    },
  ) => Promise<
    | Rpc.HandlerOutput<ZeroRpcDefinition["methods"][Name]["output"]>
    | Rpc.HandlerError<ZeroRpcDefinition["methods"][Name]>
  >;
};

export interface ZeroRpcEventEmitter {
  readonly stateChanged: (reason: string, state: ZeroState) => Promise<void>;
  readonly failoverTriggered: (event: FailoverEvent) => Promise<void>;
}

export interface ZeroRpcHandlerDeps {
  readonly policyStore: PolicyStore;
  readonly registrySync: RegistrySyncManager;
  readonly failoverEngine: FailoverEngine;
  readonly getCatalogEntries: () => readonly CatalogEntry[];
  readonly getCatalogEntry: (key: string) => CatalogEntry | undefined;
  readonly getCatalogSize: () => number;
  readonly getActiveProviderIDs?: () => Promise<ReadonlySet<string>>;
  readonly reloadModels: () => Promise<void>;
  readonly switchSessionModel: (input: SessionSwitchModelInput) => Promise<void>;
  readonly buildState: () => ZeroState;
  readonly getEmitter: () => ZeroRpcEventEmitter | undefined;
}

export function createZeroRpcHandlers(deps: ZeroRpcHandlerDeps): ZeroRpcHandlers {
  return {
    async getState() {
      return deps.buildState();
    },

    async setPolicy(input) {
      await deps.policyStore.setPolicy(input);
      await deps.reloadModels();
      const state = deps.buildState();
      await deps.getEmitter()?.stateChanged("policy_updated", state);
      return state;
    },

    async setDefaultModel(input, context) {
      const key = buildCatalogKey(input.providerID, input.modelID);
      const cached = deps.getCatalogEntry(key);
      if (deps.getCatalogSize() > 0 && cached === undefined) {
        return context.error("model_not_found", `Model ${key} not found`, {
          code: "model_not_found",
          detail: key,
        });
      }
      if (cached !== undefined && !cached.visible) {
        return context.error(
          "model_blocked_by_policy",
          `Model ${key} blocked (${cached.visibilityReason})`,
          {
            code: "model_blocked_by_policy",
            detail: cached.visibilityReason,
          },
        );
      }

      await deps.policyStore.setDefaultModel({
        providerID: input.providerID,
        modelID: input.modelID,
        ...(input.variant !== undefined ? { variant: input.variant } : {}),
      });
      await deps.reloadModels();

      let appliedToSession = false;
      if (input.sessionID !== undefined) {
        await deps.switchSessionModel({
          sessionID: input.sessionID as SessionSwitchModelInput["sessionID"],
          model: {
            id: input.modelID as SessionSwitchModelInput["model"]["id"],
            providerID: input.providerID as SessionSwitchModelInput["model"]["providerID"],
            ...(input.variant !== undefined
              ? { variant: input.variant as NonNullable<SessionSwitchModelInput["model"]["variant"]> }
              : {}),
          },
        });
        appliedToSession = true;
      }

      await deps.getEmitter()?.stateChanged("default_model_updated", deps.buildState());
      return {
        providerID: input.providerID,
        modelID: input.modelID,
        ...(input.variant !== undefined ? { variant: input.variant } : {}),
        appliedToSession,
      };
    },

    async listCatalog(input) {
      const policy = deps.policyStore.getPolicy();
      const registry = deps.registrySync.getRegistry();
      const explored = exploreCatalog(deps.getCatalogEntries(), {
        includeHidden: input.includeHidden ?? false,
        groupBy: input.groupBy ?? policy.groupBy,
        sortBy: input.sortBy ?? policy.sortBy,
        search: input.search,
        providerID: input.providerID,
        facets: input.facets,
        facetTags: input.facetTags,
        families: registry.families,
        providers: registry.providers,
      });

      return {
        totalModels: explored.totalModels,
        visibleModels: explored.visibleModels,
        groupBy: explored.groupBy,
        sortBy: explored.sortBy,
        groups: [...explored.groups],
      };
    },

    async syncRegistry(input, context) {
      const policy = deps.policyStore.getPolicy();
      const result = await deps.registrySync.sync({
        force: input.force,
        url: input.url,
        providersUrl: input.providersUrl,
        familiesUrl: input.familiesUrl,
        offlineMode: policy.offlineMode,
        signal: context.signal,
      });

      if (!result.ok) {
        return context.error(
          "registry_sync_failed",
          `Registry sync failed (${result.code}): ${result.detail}`,
          {
            code: result.code,
            detail: result.detail,
          },
        );
      }

      if (result.updated) {
        await deps.reloadModels();
        await deps.getEmitter()?.stateChanged("registry_synced_remote", deps.buildState());
      }

      return {
        updated: result.updated,
        schemaVersion: result.registry.schemaVersion,
        updatedAt: result.registry.updatedAt,
        source: result.registry.source,
        providerCount: result.registry.providers.length,
        familyCount: result.registry.families.length,
        ...(result.registry.etag !== undefined ? { etag: result.registry.etag } : {}),
      };
    },

    async listProviders(input) {
      const registry = deps.registrySync.getRegistry();
      const catalogEntries = deps.getCatalogEntries();
      const activeProviderIDs = new Set<string>();
      for (const entry of catalogEntries) {
        activeProviderIDs.add(entry.providerID.toLowerCase());
      }
      if (deps.getActiveProviderIDs !== undefined) {
        for (const providerID of await deps.getActiveProviderIDs()) {
          activeProviderIDs.add(providerID.toLowerCase());
        }
      }

      const filtered = registry.providers
        .filter(
          (provider) =>
            (input.category === undefined || provider.category === input.category) &&
            (input.zeroEligibleOnly !== true || provider.zeroEligible),
        )
        .map((provider): ProviderMeta => {
          const isBillableSubRoute =
            provider.category === "billable_router" && provider.id.includes("/");
          const matchKeys = new Set<string>([
            provider.id.toLowerCase(),
            ...provider.aliases.map((alias) => alias.toLowerCase()),
          ]);
          if (provider.opencodeProviderId !== undefined && !isBillableSubRoute) {
            matchKeys.add(provider.opencodeProviderId.toLowerCase());
          }

          let totalModelCount = 0;
          let visibleModelCount = 0;
          for (const entry of catalogEntries) {
            const matchesEntry = isBillableSubRoute
              ? matchKeys.has(entry.key.toLowerCase()) ||
                matchKeys.has(entry.modelID.toLowerCase())
              : entry.providerCategory !== "billable_router" &&
                (matchKeys.has(entry.providerID.toLowerCase()) ||
                  matchKeys.has(entry.key.toLowerCase()));
            if (matchesEntry) {
              totalModelCount += 1;
              if (entry.visible) {
                visibleModelCount += 1;
              }
            }
          }

          const matchesActiveProvider =
            !isBillableSubRoute &&
            Array.from(matchKeys).some((key) => activeProviderIDs.has(key));
          const configured = totalModelCount > 0 || matchesActiveProvider;

          return {
            ...provider,
            configured,
            visibleModelCount,
            totalModelCount,
          };
        });

      return {
        schemaVersion: registry.schemaVersion,
        updatedAt: registry.updatedAt,
        providers: filtered,
      };
    },

    async clearCooldown(input, context) {
      const cleared = await deps.failoverEngine.getCooldownStore().clear({
        key: input.key,
        providerID: input.providerID,
        modelID: input.modelID,
        all: input.all,
      });
      if (cleared === null) {
        return context.error(
          "invalid_target",
          "Provide key, providerID + modelID, or all: true",
          { code: "invalid_target" },
        );
      }

      await deps.reloadModels();
      await deps.getEmitter()?.stateChanged("cooldown_cleared", deps.buildState());
      return {
        clearedCount: cleared.clearedCount,
        remainingCooldowns: cleared.remainingCooldowns,
      };
    },

    async failoverNext(input, context) {
      const outcome = await deps.failoverEngine.failover({
        sessionID: input.sessionID,
        fromProviderID: input.fromProviderID,
        fromModelID: input.fromModelID,
        reason: input.reason ?? "manual_failover",
        statusCode: input.statusCode,
        cooldownMs: input.cooldownMs,
      });
      if (outcome === null) {
        return context.error(
          "no_failover_candidate",
          `No eligible $0 failover candidate for ${input.fromProviderID}/${input.fromModelID}`,
          {
            code: "no_failover_candidate",
            detail: buildCatalogKey(input.fromProviderID, input.fromModelID),
          },
        );
      }

      await deps.getEmitter()?.failoverTriggered(outcome.event);
      await deps.getEmitter()?.stateChanged("failover_triggered", deps.buildState());
      return {
        switched: outcome.switched,
        event: outcome.event,
      };
    },
  };
}

export { ZeroRpc };
