import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Plugin, type Model } from "@opencode/plugin";
import type { Schema } from "effect";
import { ZeroRpc } from "../rpc/contract.ts";
import {
  buildCatalogKey,
  groupAndSortCatalog,
  normalizeCatalogEntry,
  selectFailoverCandidate,
} from "../shared/catalog.ts";
import {
  DEFAULT_ZERO_POLICY,
  type CatalogEntry,
  type CooldownEntry,
  type FailoverEvent,
  type FamilyMeta,
  type GroupByAxis,
  type ModelCostTier,
  type PriceCeiling,
  type ProviderMeta,
  type RawModelInput,
  type RegistryData,
  type SortAxis,
  type ZeroDefaultModel,
  type ZeroPolicy,
  type ZeroState,
} from "../shared/types.ts";

const PLUGIN_ID = "@agyis-labs/opencode-zero";
const KEY_POLICY = "zero:policy";
const KEY_DEFAULT_MODEL = "zero:defaultModel";
const KEY_REGISTRY = "zero:registry";
const KEY_FAILOVERS = "zero:failovers";
const PREFIX_COOLDOWN = "zero:cooldown:";

const MAX_CATALOG_CACHE = 4096;
const MAX_COOLDOWN_ENTRIES = 512;
const MAX_FAILOVER_EVENTS = 100;
const DEFAULT_COOLDOWN_MS = 60_000;

const PRICE_CEILINGS: readonly PriceCeiling[] = ["off", "0.10", "0.25", "0.50"];
const GROUP_AXES: readonly GroupByAxis[] = ["family", "exact_model", "provider", "flat"];
const SORT_AXES: readonly SortAxis[] = [
  "context_desc",
  "context_asc",
  "name_asc",
  "model_id_asc",
  "price_asc",
  "release_desc",
  "pool_size_desc",
];

interface RawProvidersFile {
  readonly schemaVersion: string;
  readonly updatedAt: string;
  readonly providers: readonly ProviderMeta[];
}

interface RawFamiliesFile {
  readonly schemaVersion: string;
  readonly updatedAt: string;
  readonly families: readonly FamilyMeta[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toStorageJson(value: unknown): Schema.Json {
  return JSON.parse(JSON.stringify(value)) as Schema.Json;
}

function boolOr(raw: Record<string, unknown>, key: string, fallback: boolean): boolean {
  return typeof raw[key] === "boolean" ? raw[key] : fallback;
}

function oneOfOr<T extends string>(
  raw: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  const val = raw[key];
  return typeof val === "string" && (allowed as readonly string[]).includes(val)
    ? (val as T)
    : fallback;
}

function stringListOr(raw: Record<string, unknown>, key: string): readonly string[] {
  const val = raw[key];
  return Array.isArray(val) ? val.filter((item): item is string => typeof item === "string") : [];
}

function parsePolicy(raw: unknown): ZeroPolicy {
  if (!isRecord(raw)) {
    return { ...DEFAULT_ZERO_POLICY };
  }
  return {
    enabled: boolOr(raw, "enabled", DEFAULT_ZERO_POLICY.enabled),
    hideBillable: boolOr(raw, "hideBillable", DEFAULT_ZERO_POLICY.hideBillable),
    includeFreePromos: boolOr(raw, "includeFreePromos", DEFAULT_ZERO_POLICY.includeFreePromos),
    includePlanIncluded: boolOr(raw, "includePlanIncluded", DEFAULT_ZERO_POLICY.includePlanIncluded),
    includeUnbilled: boolOr(raw, "includeUnbilled", DEFAULT_ZERO_POLICY.includeUnbilled),
    hideBrokenTraps: boolOr(raw, "hideBrokenTraps", DEFAULT_ZERO_POLICY.hideBrokenTraps),
    hideDiscontinued: boolOr(raw, "hideDiscontinued", DEFAULT_ZERO_POLICY.hideDiscontinued),
    hidePrivacyCaveats: boolOr(raw, "hidePrivacyCaveats", DEFAULT_ZERO_POLICY.hidePrivacyCaveats),
    priceCeiling: oneOfOr(raw, "priceCeiling", PRICE_CEILINGS, DEFAULT_ZERO_POLICY.priceCeiling),
    groupBy: oneOfOr(raw, "groupBy", GROUP_AXES, DEFAULT_ZERO_POLICY.groupBy),
    sortBy: oneOfOr(raw, "sortBy", SORT_AXES, DEFAULT_ZERO_POLICY.sortBy),
    autoFailoverOn429: boolOr(raw, "autoFailoverOn429", DEFAULT_ZERO_POLICY.autoFailoverOn429),
    pinnedModels: stringListOr(raw, "pinnedModels"),
    blockedProviders: stringListOr(raw, "blockedProviders"),
  };
}

function parseDefaultModel(raw: unknown): ZeroDefaultModel | undefined {
  if (!isRecord(raw)) return undefined;
  const { providerID, modelID, variant } = raw;
  if (typeof providerID !== "string" || typeof modelID !== "string") return undefined;
  return { providerID, modelID, ...(typeof variant === "string" ? { variant } : {}) };
}

function parseCooldownEntry(raw: unknown): CooldownEntry | undefined {
  if (!isRecord(raw)) return undefined;
  const { key, providerID, modelID, reason, startedAt, expiresAt, hitCount, statusCode } = raw;
  if (
    typeof key !== "string" ||
    typeof providerID !== "string" ||
    typeof modelID !== "string" ||
    typeof reason !== "string" ||
    typeof startedAt !== "number" ||
    typeof expiresAt !== "number" ||
    typeof hitCount !== "number"
  ) {
    return undefined;
  }
  return {
    key,
    providerID,
    modelID,
    reason,
    ...(typeof statusCode === "number" ? { statusCode } : {}),
    startedAt,
    expiresAt,
    hitCount,
  };
}

function parseFailoverEvents(raw: unknown): FailoverEvent[] {
  if (!Array.isArray(raw)) return [];
  const events: FailoverEvent[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const {
      id,
      timestamp,
      fromProviderID,
      fromModelID,
      toProviderID,
      toModelID,
      reason,
      familyID,
      sessionID,
      statusCode,
    } = item;
    if (
      typeof id === "string" &&
      typeof timestamp === "number" &&
      typeof fromProviderID === "string" &&
      typeof fromModelID === "string" &&
      typeof toProviderID === "string" &&
      typeof toModelID === "string" &&
      typeof reason === "string" &&
      typeof familyID === "string"
    ) {
      events.push({
        id,
        timestamp,
        ...(typeof sessionID === "string" ? { sessionID } : {}),
        fromProviderID,
        fromModelID,
        toProviderID,
        toModelID,
        reason,
        ...(typeof statusCode === "number" ? { statusCode } : {}),
        familyID,
      });
    }
  }
  return events.slice(-MAX_FAILOVER_EVENTS);
}

function parseCachedRegistry(raw: unknown): RegistryData | undefined {
  if (!isRecord(raw)) return undefined;
  const { schemaVersion, updatedAt, source, providers, families, etag } = raw;
  if (
    typeof schemaVersion !== "string" ||
    typeof updatedAt !== "string" ||
    (source !== "embedded" && source !== "remote" && source !== "cache") ||
    !Array.isArray(providers) ||
    !Array.isArray(families)
  ) {
    return undefined;
  }
  return {
    schemaVersion,
    updatedAt,
    ...(typeof etag === "string" ? { etag } : {}),
    source: "cache",
    providers: providers as readonly ProviderMeta[],
    families: families as readonly FamilyMeta[],
  };
}

async function loadEmbeddedRegistry(): Promise<RegistryData> {
  const fallback: RegistryData = {
    schemaVersion: "1.0.0",
    updatedAt: new Date(0).toISOString(),
    source: "embedded",
    providers: [],
    families: [],
  };
  try {
    const serverDir = dirname(fileURLToPath(import.meta.url));
    const [providersText, familiesText] = await Promise.all([
      readFile(resolve(serverDir, "../../registry/providers.json"), "utf8"),
      readFile(resolve(serverDir, "../../registry/families.json"), "utf8"),
    ]);
    const pFile = JSON.parse(providersText) as RawProvidersFile;
    const fFile = JSON.parse(familiesText) as RawFamiliesFile;
    return {
      schemaVersion: pFile.schemaVersion ?? "1.0.0",
      updatedAt: pFile.updatedAt >= fFile.updatedAt ? pFile.updatedAt : fFile.updatedAt,
      source: "embedded",
      providers: Array.isArray(pFile.providers) ? pFile.providers : [],
      families: Array.isArray(fFile.families) ? fFile.families : [],
    };
  } catch (error) {
    console.warn(`[${PLUGIN_ID}] Embedded registry load failed; using empty fallback:`, error);
    return fallback;
  }
}

function toRawModelInput(model: Model.Info): RawModelInput {
  const cost: ModelCostTier[] = model.cost.map((entry) => ({
    input: Number(entry.input),
    output: Number(entry.output),
    cache: { read: Number(entry.cache.read), write: Number(entry.cache.write) },
    ...(entry.tier !== undefined ? { tier: { type: entry.tier.type, size: entry.tier.size } } : {}),
  }));

  const capabilities: string[] = [];
  if (model.capabilities.tools) capabilities.push("tool_use");
  if (model.capabilities.input.includes("image")) capabilities.push("vision");
  if (model.limit.context >= 128_000) capabilities.push("long_context");

  const releaseDate =
    Number.isFinite(model.time.released) && model.time.released > 0
      ? new Date(model.time.released).toISOString().slice(0, 10)
      : undefined;
  const promo = model.experimental?.promotion;

  return {
    id: String(model.id),
    providerID: String(model.providerID),
    name: model.name,
    ...(model.family !== undefined ? { family: String(model.family) } : {}),
    ...(releaseDate !== undefined ? { releaseDate } : {}),
    contextLimit: model.limit.context,
    outputLimit: model.limit.output,
    cost,
    ...(promo !== undefined
      ? { experimental: { promotion: { factor: promo.factor, until: promo.until } } }
      : {}),
    capabilities,
    variants: model.variants.map((variant) => String(variant.id)),
    status: model.status,
  };
}

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void {
  if (map.has(key)) map.delete(key);
  while (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  map.set(key, value);
}

export default Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    let policy: ZeroPolicy = parsePolicy(await ctx.storage.get(KEY_POLICY));
    let defaultModel: ZeroDefaultModel | undefined = parseDefaultModel(
      await ctx.storage.get(KEY_DEFAULT_MODEL),
    );
    let registry: RegistryData =
      parseCachedRegistry(await ctx.storage.get(KEY_REGISTRY)) ?? (await loadEmbeddedRegistry());
    let recentFailovers: FailoverEvent[] = parseFailoverEvents(
      await ctx.storage.get(KEY_FAILOVERS),
    );

    const catalogCache = new Map<string, CatalogEntry>();
    const cooldowns = new Map<string, CooldownEntry>();

    const scanned = await ctx.storage.scan({ prefix: PREFIX_COOLDOWN, limit: MAX_COOLDOWN_ENTRIES });
    const nowInit = Date.now();
    for (const row of scanned.entries) {
      const parsed = parseCooldownEntry(row.value);
      if (parsed === undefined || parsed.expiresAt <= nowInit) {
        await ctx.storage.remove(row.key);
      } else {
        setBoundedMap(cooldowns, parsed.key, parsed, MAX_COOLDOWN_ENTRIES);
      }
    }

    function pruneExpiredCooldowns(now = Date.now()): CooldownEntry[] {
      const active: CooldownEntry[] = [];
      for (const [key, entry] of cooldowns) {
        if (entry.expiresAt <= now) cooldowns.delete(key);
        else active.push(entry);
      }
      return active;
    }

    function buildZeroState(): ZeroState {
      const activeCooldowns = pruneExpiredCooldowns();
      let visibleModels = 0;
      for (const entry of catalogCache.values()) {
        if (entry.visible) visibleModels += 1;
      }
      return {
        policy,
        ...(defaultModel !== undefined ? { defaultModel } : {}),
        registryVersion: registry.schemaVersion,
        registrySource: registry.source,
        registryUpdatedAt: registry.updatedAt,
        totalModels: catalogCache.size,
        visibleModels,
        activeCooldowns,
        recentFailovers: [...recentFailovers],
      };
    }

    async function performFailover(params: {
      readonly sessionID?: string | undefined;
      readonly fromProviderID: string;
      readonly fromModelID: string;
      readonly reason: string;
      readonly statusCode?: number | undefined;
      readonly cooldownMs?: number | undefined;
    }): Promise<{ readonly switched: boolean; readonly event: FailoverEvent } | null> {
      const now = Date.now();
      const fromKey = buildCatalogKey(params.fromProviderID, params.fromModelID);
      const prev = cooldowns.get(fromKey);
      const durationMs =
        params.cooldownMs !== undefined && params.cooldownMs > 0
          ? params.cooldownMs
          : DEFAULT_COOLDOWN_MS;
      const cdEntry: CooldownEntry = {
        key: fromKey,
        providerID: params.fromProviderID,
        modelID: params.fromModelID,
        reason: params.reason,
        ...(params.statusCode !== undefined ? { statusCode: params.statusCode } : {}),
        startedAt: now,
        expiresAt: now + durationMs,
        hitCount: (prev?.hitCount ?? 0) + 1,
      };
      setBoundedMap(cooldowns, fromKey, cdEntry, MAX_COOLDOWN_ENTRIES);
      await ctx.storage.set(`${PREFIX_COOLDOWN}${fromKey}`, toStorageJson(cdEntry));

      const cooldownKeys = new Set(pruneExpiredCooldowns(now).map((item) => item.key));
      const candidate = selectFailoverCandidate(
        Array.from(catalogCache.values()),
        fromKey,
        cooldownKeys,
      );
      if (candidate === null) return null;

      const event: FailoverEvent = {
        id: `fo_${now}_${Math.random().toString(36).slice(2, 8)}`,
        timestamp: now,
        ...(params.sessionID !== undefined ? { sessionID: params.sessionID } : {}),
        fromProviderID: params.fromProviderID,
        fromModelID: params.fromModelID,
        toProviderID: candidate.providerID,
        toModelID: candidate.modelID,
        reason: params.reason,
        ...(params.statusCode !== undefined ? { statusCode: params.statusCode } : {}),
        familyID: candidate.familyID,
      };
      recentFailovers = [...recentFailovers.slice(-(MAX_FAILOVER_EVENTS - 1)), event];
      await ctx.storage.set(KEY_FAILOVERS, toStorageJson(recentFailovers));

      let switched = false;
      if (params.sessionID !== undefined) {
        await ctx.session.switchModel({
          sessionID: params.sessionID,
          model: { id: candidate.modelID, providerID: candidate.providerID },
        });
        switched = true;
      }
      return { switched, event };
    }

    const transformReg = await ctx.model.transform((editor) => {
      const now = Date.now();
      pruneExpiredCooldowns(now);
      catalogCache.clear();

      for (const model of editor.list()) {
        const raw = toRawModelInput(model);
        const key = buildCatalogKey(raw.providerID, raw.id);
        const entry = normalizeCatalogEntry(raw, policy, {
          providers: registry.providers,
          families: registry.families,
          cooldown: cooldowns.get(key),
          now,
        });
        setBoundedMap(catalogCache, entry.key, entry, MAX_CATALOG_CACHE);
        editor.update(model.providerID, model.id, (draft) => {
          draft.enabled = entry.visible;
        });
      }

      if (defaultModel !== undefined) {
        const target = catalogCache.get(buildCatalogKey(defaultModel.providerID, defaultModel.modelID));
        if (target !== undefined && target.visible) {
          editor.default.set(defaultModel.providerID, defaultModel.modelID);
        }
      }
    });

    const rpcReg = await ctx.rpc.register(ZeroRpc, {
      async getState() {
        return buildZeroState();
      },

      async setPolicy(input) {
        policy = {
          enabled: input.enabled ?? policy.enabled,
          hideBillable: input.hideBillable ?? policy.hideBillable,
          includeFreePromos: input.includeFreePromos ?? policy.includeFreePromos,
          includePlanIncluded: input.includePlanIncluded ?? policy.includePlanIncluded,
          includeUnbilled: input.includeUnbilled ?? policy.includeUnbilled,
          hideBrokenTraps: input.hideBrokenTraps ?? policy.hideBrokenTraps,
          hideDiscontinued: input.hideDiscontinued ?? policy.hideDiscontinued,
          hidePrivacyCaveats: input.hidePrivacyCaveats ?? policy.hidePrivacyCaveats,
          priceCeiling: input.priceCeiling ?? policy.priceCeiling,
          groupBy: input.groupBy ?? policy.groupBy,
          sortBy: input.sortBy ?? policy.sortBy,
          autoFailoverOn429: input.autoFailoverOn429 ?? policy.autoFailoverOn429,
          pinnedModels: input.pinnedModels !== undefined ? [...input.pinnedModels] : policy.pinnedModels,
          blockedProviders:
            input.blockedProviders !== undefined ? [...input.blockedProviders] : policy.blockedProviders,
        };
        await ctx.storage.set(KEY_POLICY, toStorageJson(policy));
        await ctx.model.reload();
        const state = buildZeroState();
        await rpcReg.events.emit("stateChanged", { reason: "policy_updated", state });
        return state;
      },

      async setDefaultModel(input, context) {
        const key = buildCatalogKey(input.providerID, input.modelID);
        const cached = catalogCache.get(key);
        if (catalogCache.size > 0 && cached === undefined) {
          return context.error("model_not_found", `Model ${key} not found`, {
            code: "model_not_found",
            detail: key,
          });
        }
        if (cached !== undefined && !cached.visible) {
          return context.error("model_blocked_by_policy", `Model ${key} blocked (${cached.visibilityReason})`, {
            code: "model_blocked_by_policy",
            detail: cached.visibilityReason,
          });
        }

        defaultModel = {
          providerID: input.providerID,
          modelID: input.modelID,
          ...(input.variant !== undefined ? { variant: input.variant } : {}),
        };
        await ctx.storage.set(KEY_DEFAULT_MODEL, toStorageJson(defaultModel));
        await ctx.model.reload();

        let appliedToSession = false;
        if (input.sessionID !== undefined) {
          await ctx.session.switchModel({
            sessionID: input.sessionID,
            model: {
              id: input.modelID,
              providerID: input.providerID,
              ...(input.variant !== undefined ? { variant: input.variant } : {}),
            },
          });
          appliedToSession = true;
        }
        await rpcReg.events.emit("stateChanged", { reason: "default_model_updated", state: buildZeroState() });
        return {
          providerID: input.providerID,
          modelID: input.modelID,
          ...(input.variant !== undefined ? { variant: input.variant } : {}),
          appliedToSession,
        };
      },

      async listCatalog(input) {
        const groupBy = input.groupBy ?? policy.groupBy;
        const sortBy = input.sortBy ?? policy.sortBy;
        const includeHidden = input.includeHidden ?? false;
        const search = input.search?.trim().toLowerCase();
        const allEntries = Array.from(catalogCache.values());
        let visibleModels = 0;
        const filtered: CatalogEntry[] = [];

        for (const entry of allEntries) {
          if (entry.visible) visibleModels += 1;
          if (!includeHidden && !entry.visible) continue;
          if (input.providerID !== undefined && entry.providerID !== input.providerID) continue;
          if (search !== undefined && search.length > 0) {
            const hay = `${entry.key} ${entry.name} ${entry.familyID} ${entry.providerID}`.toLowerCase();
            if (!hay.includes(search)) continue;
          }
          filtered.push(entry);
        }
        return {
          totalModels: allEntries.length,
          visibleModels,
          groupBy,
          sortBy,
          groups: [...groupAndSortCatalog(filtered, groupBy, sortBy)],
        };
      },

      async syncRegistry(input, context) {
        if (input.url === undefined || input.url.trim().length === 0) {
          registry = await loadEmbeddedRegistry();
          await ctx.storage.set(KEY_REGISTRY, toStorageJson(registry));
          await ctx.model.reload();
          await rpcReg.events.emit("stateChanged", { reason: "registry_reloaded_embedded", state: buildZeroState() });
          return {
            updated: true,
            schemaVersion: registry.schemaVersion,
            updatedAt: registry.updatedAt,
            source: registry.source,
            providerCount: registry.providers.length,
            familyCount: registry.families.length,
            ...(registry.etag !== undefined ? { etag: registry.etag } : {}),
          };
        }
        try {
          const headers: Record<string, string> = { accept: "application/json" };
          if (input.force !== true && registry.etag !== undefined) headers["if-none-match"] = registry.etag;
          const res = await fetch(input.url, { headers });
          if (res.status === 304) {
            return {
              updated: false,
              schemaVersion: registry.schemaVersion,
              updatedAt: registry.updatedAt,
              source: registry.source,
              providerCount: registry.providers.length,
              familyCount: registry.families.length,
              ...(registry.etag !== undefined ? { etag: registry.etag } : {}),
            };
          }
          if (!res.ok) {
            return context.error("registry_sync_failed", `HTTP ${res.status}`, {
              code: "http_error",
              detail: String(res.status),
            });
          }
          const payload: unknown = await res.json();
          if (!isRecord(payload)) {
            return context.error("registry_sync_failed", "Invalid registry payload", { code: "invalid_payload" });
          }
          const etag = res.headers.get("etag") ?? registry.etag;
          registry = {
            schemaVersion: typeof payload["schemaVersion"] === "string" ? payload["schemaVersion"] : registry.schemaVersion,
            updatedAt: typeof payload["updatedAt"] === "string" ? payload["updatedAt"] : new Date().toISOString(),
            ...(etag !== undefined ? { etag } : {}),
            source: "remote",
            providers: Array.isArray(payload["providers"]) ? (payload["providers"] as readonly ProviderMeta[]) : registry.providers,
            families: Array.isArray(payload["families"]) ? (payload["families"] as readonly FamilyMeta[]) : registry.families,
          };
          await ctx.storage.set(KEY_REGISTRY, toStorageJson(registry));
          await ctx.model.reload();
          await rpcReg.events.emit("stateChanged", { reason: "registry_synced_remote", state: buildZeroState() });
          return {
            updated: true,
            schemaVersion: registry.schemaVersion,
            updatedAt: registry.updatedAt,
            source: registry.source,
            providerCount: registry.providers.length,
            familyCount: registry.families.length,
            ...(registry.etag !== undefined ? { etag: registry.etag } : {}),
          };
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          return context.error("registry_sync_failed", `Registry sync failed: ${detail}`, {
            code: "network_error",
            detail,
          });
        }
      },

      async listProviders(input) {
        const filtered = registry.providers.filter(
          (provider) =>
            (input.category === undefined || provider.category === input.category) &&
            (input.zeroEligibleOnly !== true || provider.zeroEligible),
        );
        return { schemaVersion: registry.schemaVersion, updatedAt: registry.updatedAt, providers: [...filtered] };
      },

      async clearCooldown(input, context) {
        let clearedCount = 0;
        if (input.all === true) {
          const keys = Array.from(cooldowns.keys());
          cooldowns.clear();
          for (const key of keys) {
            await ctx.storage.remove(`${PREFIX_COOLDOWN}${key}`);
            clearedCount += 1;
          }
        } else {
          const targetKey =
            input.key ??
            (input.providerID !== undefined && input.modelID !== undefined
              ? buildCatalogKey(input.providerID, input.modelID)
              : undefined);
          if (targetKey === undefined) {
            return context.error("invalid_target", "Provide key, providerID + modelID, or all: true", {
              code: "invalid_target",
            });
          }
          if (cooldowns.delete(targetKey)) clearedCount = 1;
          await ctx.storage.remove(`${PREFIX_COOLDOWN}${targetKey}`);
        }
        await ctx.model.reload();
        const remainingCooldowns = pruneExpiredCooldowns();
        await rpcReg.events.emit("stateChanged", { reason: "cooldown_cleared", state: buildZeroState() });
        return { clearedCount, remainingCooldowns };
      },

      async failoverNext(input, context) {
        const result = await performFailover({
          sessionID: input.sessionID,
          fromProviderID: input.fromProviderID,
          fromModelID: input.fromModelID,
          reason: input.reason ?? "manual_failover",
          statusCode: input.statusCode,
          cooldownMs: input.cooldownMs,
        });
        if (result === null) {
          return context.error(
            "no_failover_candidate",
            `No eligible $0 failover candidate for ${input.fromProviderID}/${input.fromModelID}`,
            { code: "no_failover_candidate", detail: buildCatalogKey(input.fromProviderID, input.fromModelID) },
          );
        }
        await rpcReg.events.emit("failoverTriggered", { event: result.event });
        await rpcReg.events.emit("stateChanged", { reason: "failover_triggered", state: buildZeroState() });
        return result;
      },
    });

    const retryHookReg = await ctx.session.hook("retry", async (input) => {
      if (!policy.autoFailoverOn429 || input.error.status !== 429) return;
      const result = await performFailover({
        sessionID: String(input.sessionID),
        fromProviderID: String(input.model.providerID),
        fromModelID: String(input.model.id),
        reason: input.error.message || "http_429_rate_limit",
        statusCode: 429,
        cooldownMs: input.error.retryAfterMs ?? DEFAULT_COOLDOWN_MS,
      });
      if (result !== null) {
        await rpcReg.events.emit("failoverTriggered", { event: result.event });
        await rpcReg.events.emit("stateChanged", { reason: "auto_failover_429", state: buildZeroState() });
      }
    });

    await ctx.model.reload();

    return async () => {
      await retryHookReg.dispose();
      await transformReg.dispose();
      await rpcReg.dispose();
    };
  },
});
