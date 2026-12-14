import { Plugin, type Model } from "@opencode/plugin";
import { ZeroRpc } from "../rpc/contract.ts";
import {
  buildCatalogKey,
  normalizeCatalogEntry,
} from "../shared/catalog.ts";
import type {
  CatalogEntry,
  ModelCostTier,
  RawModelInput,
  ZeroState,
} from "../shared/types.ts";
import {
  CooldownStore,
  FailoverEngine,
  MAX_COOLDOWN_ENTRIES,
  type CredentialAdapter,
  type IntegrationAdapter,
} from "./failover.ts";
import { PolicyStore } from "./policy-store.ts";
import { RegistrySyncManager } from "./registry-sync.ts";
import {
  createZeroRpcHandlers,
  type ZeroRpcEventEmitter,
} from "./rpc-handlers.ts";

export const PLUGIN_ID = "@agyis-labs/opencode-zero";
export const MAX_CATALOG_CACHE = 4096;

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void {
  if (map.has(key)) {
    map.delete(key);
  }
  while (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  map.set(key, value);
}

function readOptionalContextOver(entry: unknown): number | undefined {
  if (typeof entry !== "object" || entry === null) {
    return undefined;
  }
  const candidate = (entry as { readonly contextOver?: unknown }).contextOver;
  return typeof candidate === "number" && Number.isFinite(candidate) ? candidate : undefined;
}

export function toRawModelInput(model: Model.Info): RawModelInput {
  const cost: ModelCostTier[] = (model.cost ?? []).map((entry) => {
    const contextOver = readOptionalContextOver(entry);
    return {
      input: Number(entry.input),
      output: Number(entry.output),
      ...(entry.cache !== undefined
        ? { cache: { read: Number(entry.cache.read), write: Number(entry.cache.write) } }
        : {}),
      ...(entry.tier !== undefined
        ? { tier: { type: entry.tier.type, size: entry.tier.size } }
        : {}),
      ...(contextOver !== undefined ? { contextOver } : {}),
    };
  });

  const capInput = model.capabilities?.input ?? [];
  const variants = model.variants ?? [];
  const supportsTools = Boolean(model.capabilities?.tools ?? true);
  const supportsVision = capInput.includes("image");
  const supportsReasoning =
    model.compatibility?.reasoningField !== undefined ||
    model.compatibility?.requireReasoning === true ||
    variants.some((variant) => {
      const idLower = String(variant.id).toLowerCase();
      return idLower.includes("think") || idLower.includes("reason");
    });

  const capabilities: string[] = [];
  if (supportsTools) capabilities.push("tool_use");
  if (supportsVision) capabilities.push("vision");
  if (supportsReasoning) capabilities.push("reasoning");
  if ((model.limit?.context ?? 0) >= 128_000) capabilities.push("long_context");

  const released = model.time?.released ?? 0;
  const releaseDate =
    Number.isFinite(released) && released > 0
      ? new Date(released).toISOString().slice(0, 10)
      : undefined;
  const promo = model.experimental?.promotion;

  return {
    id: String(model.id),
    providerID: String(model.providerID),
    name: model.name,
    ...(model.family !== undefined ? { family: String(model.family) } : {}),
    ...(releaseDate !== undefined ? { releaseDate } : {}),
    contextLimit: model.limit?.context ?? 0,
    outputLimit: model.limit?.output ?? 0,
    cost,
    ...(promo !== undefined
      ? { experimental: { promotion: { factor: promo.factor, until: promo.until } } }
      : {}),
    capabilities,
    supportsTools,
    supportsVision,
    supportsReasoning,
    variants: variants.map((variant) => String(variant.id)),
    status: model.status,
  };
}

export default Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    const policyStore = new PolicyStore(ctx.storage, ctx.options);
    const { options } = await policyStore.hydrate();

    const registrySync = new RegistrySyncManager({
      storage: ctx.storage,
      defaultUrl: options.registryUrl,
      defaultProvidersUrl: options.providersUrl,
      defaultFamiliesUrl: options.familiesUrl,
    });
    await registrySync.hydrate();

    const catalogCache = new Map<string, CatalogEntry>();
    const cooldownStore = new CooldownStore(ctx.storage, MAX_COOLDOWN_ENTRIES);

    let emitter: ZeroRpcEventEmitter | undefined;

    function buildZeroState(): ZeroState {
      const activeCooldowns = cooldownStore.prune();
      const registry = registrySync.getRegistry();
      const defaultModel = policyStore.getDefaultModel();
      let visibleModels = 0;
      for (const entry of catalogCache.values()) {
        if (entry.visible) {
          visibleModels += 1;
        }
      }
      return {
        policy: policyStore.getPolicy(),
        ...(defaultModel !== undefined ? { defaultModel } : {}),
        registryVersion: registry.schemaVersion,
        registrySource: registry.source,
        registryUpdatedAt: registry.updatedAt,
        totalModels: catalogCache.size,
        visibleModels,
        activeCooldowns,
        recentFailovers: [...failoverEngine.getRecentFailovers()],
      };
    }

    const credentialAdapter: CredentialAdapter | undefined =
      ctx.credential !== undefined && typeof ctx.credential.activate === "function"
        ? ctx.credential
        : undefined;

    const integrationAdapter: IntegrationAdapter | undefined =
      ctx.integration !== undefined
        ? (ctx.integration as unknown as IntegrationAdapter)
        : undefined;

    const failoverEngine = new FailoverEngine({
      storage: ctx.storage,
      session: ctx.session,
      credential: credentialAdapter,
      integration: integrationAdapter,
      getPolicy: () => policyStore.getPolicy(),
      getCatalogEntries: () => Array.from(catalogCache.values()),
      getCredentialPools: () => policyStore.getOptions().credentialPools,
      defaultCooldownMs: options.defaultCooldownMs,
      cooldownStore,
      onFailover: async (outcome, reasonTag) => {
        await emitter?.failoverTriggered(outcome.event);
        await emitter?.stateChanged(reasonTag, buildZeroState());
      },
    });
    await failoverEngine.hydrate();

    const transformReg = await ctx.model.transform((editor) => {
      const now = Date.now();
      cooldownStore.prune(now);
      catalogCache.clear();

      const policy = policyStore.getPolicy();
      const registry = registrySync.getRegistry();

      for (const model of editor.list()) {
        const raw = toRawModelInput(model);
        const key = buildCatalogKey(raw.providerID, raw.id);
        const entry = normalizeCatalogEntry(raw, policy, {
          providers: registry.providers,
          families: registry.families,
          cooldown: cooldownStore.get(key, now),
          now,
        });
        setBoundedMap(catalogCache, entry.key, entry, MAX_CATALOG_CACHE);
        editor.update(model.providerID, model.id, (draft) => {
          draft.enabled = entry.visible;
        });
      }

      const defaultModel = policyStore.getDefaultModel();
      if (defaultModel !== undefined) {
        const target = catalogCache.get(
          buildCatalogKey(defaultModel.providerID, defaultModel.modelID),
        );
        if (target !== undefined && target.visible) {
          editor.default.set(defaultModel.providerID, defaultModel.modelID);
        }
      }
    });

    const getActiveProviderIDs = async (): Promise<ReadonlySet<string>> => {
      const ids = new Set<string>();
      for (const entry of catalogCache.values()) {
        ids.add(entry.providerID.toLowerCase());
      }
      const listFn = (
        ctx.provider as { readonly list?: () => Promise<unknown> } | undefined
      )?.list;
      if (typeof listFn === "function") {
        try {
          const raw = await listFn();
          const items = Array.isArray(raw)
            ? raw
            : typeof raw === "object" &&
                raw !== null &&
                "data" in raw &&
                Array.isArray((raw as { readonly data?: unknown }).data)
              ? (raw as { readonly data: readonly unknown[] }).data
              : [];
          for (const item of items) {
            if (typeof item === "object" && item !== null && "id" in item) {
              const id = (item as { readonly id?: unknown }).id;
              if (typeof id === "string" && id.trim().length > 0) {
                ids.add(id.trim().toLowerCase());
              }
            }
          }
        } catch (error) {
          console.warn("[@agyis-labs/opencode-zero] provider.list lookup failed:", error);
        }
      }
      return ids;
    };

    const handlers = createZeroRpcHandlers({
      policyStore,
      registrySync,
      failoverEngine,
      getCatalogEntries: () => Array.from(catalogCache.values()),
      getCatalogEntry: (key) => catalogCache.get(key),
      getCatalogSize: () => catalogCache.size,
      getActiveProviderIDs,
      reloadModels: () => ctx.model.reload(),
      switchSessionModel: (input) => ctx.session.switchModel(input),
      buildState: buildZeroState,
      getEmitter: () => emitter,
    });

    const rpcReg = await ctx.rpc.register(ZeroRpc, handlers);
    emitter = {
      stateChanged: async (reason, state) => {
        await rpcReg.events.emit("stateChanged", { reason, state });
      },
      failoverTriggered: async (event) => {
        await rpcReg.events.emit("failoverTriggered", { event });
      },
    };

    // Register http.response first, then retry so both sanctioned hooks observe 429/503/402/403.
    const httpResponseHookReg = await ctx.session.hook("http.response", async (input) => {
      await failoverEngine.handleHttpResponse(input);
    });

    const retryHookReg = await ctx.session.hook("retry", async (input) => {
      await failoverEngine.handleRetry(input);
    });

    await ctx.model.reload();

    // Non-blocking background ETag registry sync on boot (cancelled cleanly on dispose).
    const bootAbort = new AbortController();
    let disposed = false;
    let bootSyncTimer: ReturnType<typeof setTimeout> | undefined;

    if (!policyStore.getPolicy().offlineMode && options.autoSyncOnBoot !== false) {
      bootSyncTimer = setTimeout(() => {
        if (disposed || policyStore.getPolicy().offlineMode) {
          return;
        }
        void (async () => {
          const result = await registrySync.sync({
            offlineMode: policyStore.getPolicy().offlineMode,
            signal: bootAbort.signal,
          });
          if (!disposed && result.ok && result.updated) {
            await ctx.model.reload();
            await emitter?.stateChanged("registry_synced_boot", buildZeroState());
          }
        })();
      }, 0);
      if (typeof bootSyncTimer === "object" && "unref" in bootSyncTimer && typeof bootSyncTimer.unref === "function") {
        bootSyncTimer.unref();
      }
    }

    return async () => {
      disposed = true;
      if (bootSyncTimer !== undefined) {
        clearTimeout(bootSyncTimer);
      }
      bootAbort.abort();
      await retryHookReg.dispose();
      await httpResponseHookReg.dispose();
      await transformReg.dispose();
      await rpcReg.dispose();
    };
  },
});
