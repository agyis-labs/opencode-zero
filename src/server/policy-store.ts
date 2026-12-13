import type { Plugin } from "@opencode/plugin";
import type { Schema } from "effect";
import type { ZeroPolicyPatch } from "../rpc/contract.ts";
import {
  DEFAULT_ZERO_POLICY,
  type CooldownEntry,
  type FailoverAction,
  type FailoverEvent,
  type GroupByAxis,
  type PriceCeiling,
  type SortAxis,
  type ZeroDefaultModel,
  type ZeroPluginOptions,
  type ZeroPolicy,
} from "../shared/types.ts";

export const KEY_POLICY = "zero:policy";
export const KEY_DEFAULT_MODEL = "zero:defaultModel";
export const KEY_REGISTRY = "zero:registry";
export const KEY_FAILOVERS = "zero:failovers";
export const PREFIX_COOLDOWN = "zero:cooldown:";

export const MAX_FAILOVER_EVENTS = 100;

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

export type ZeroStorageAdapter = Pick<
  Plugin.Context["storage"],
  "get" | "set" | "remove" | "scan"
>;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function toStorageJson(value: unknown): Schema.Json {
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

function stringListOr(
  raw: Record<string, unknown>,
  key: string,
  fallback: readonly string[],
): readonly string[] {
  const val = raw[key];
  return Array.isArray(val)
    ? val.filter((item): item is string => typeof item === "string")
    : [...fallback];
}

export function parsePolicy(
  raw: unknown,
  fallback: ZeroPolicy = DEFAULT_ZERO_POLICY,
): ZeroPolicy {
  if (!isRecord(raw)) {
    return {
      ...fallback,
      pinnedModels: [...fallback.pinnedModels],
      blockedProviders: [...fallback.blockedProviders],
    };
  }
  return {
    enabled: boolOr(raw, "enabled", fallback.enabled),
    hideBillable: boolOr(raw, "hideBillable", fallback.hideBillable),
    includeFreePromos: boolOr(raw, "includeFreePromos", fallback.includeFreePromos),
    includeFreeSandboxes: boolOr(raw, "includeFreeSandboxes", fallback.includeFreeSandboxes),
    includePlanIncluded: boolOr(raw, "includePlanIncluded", fallback.includePlanIncluded),
    includeUnbilled: boolOr(raw, "includeUnbilled", fallback.includeUnbilled),
    requireTools: boolOr(raw, "requireTools", fallback.requireTools),
    hideBrokenTraps: boolOr(raw, "hideBrokenTraps", fallback.hideBrokenTraps),
    hideDiscontinued: boolOr(raw, "hideDiscontinued", fallback.hideDiscontinued),
    hidePrivacyCaveats: boolOr(raw, "hidePrivacyCaveats", fallback.hidePrivacyCaveats),
    offlineMode: boolOr(raw, "offlineMode", fallback.offlineMode),
    priceCeiling: oneOfOr(raw, "priceCeiling", PRICE_CEILINGS, fallback.priceCeiling),
    groupBy: oneOfOr(raw, "groupBy", GROUP_AXES, fallback.groupBy),
    sortBy: oneOfOr(raw, "sortBy", SORT_AXES, fallback.sortBy),
    autoFailoverOn429: boolOr(raw, "autoFailoverOn429", fallback.autoFailoverOn429),
    pinnedModels: stringListOr(raw, "pinnedModels", fallback.pinnedModels),
    blockedProviders: stringListOr(raw, "blockedProviders", fallback.blockedProviders),
  };
}

export function mergePolicy(base: ZeroPolicy, patch: ZeroPolicyPatch): ZeroPolicy {
  return {
    enabled: patch.enabled ?? base.enabled,
    hideBillable: patch.hideBillable ?? base.hideBillable,
    includeFreePromos: patch.includeFreePromos ?? base.includeFreePromos,
    includeFreeSandboxes: patch.includeFreeSandboxes ?? base.includeFreeSandboxes,
    includePlanIncluded: patch.includePlanIncluded ?? base.includePlanIncluded,
    includeUnbilled: patch.includeUnbilled ?? base.includeUnbilled,
    requireTools: patch.requireTools ?? base.requireTools,
    hideBrokenTraps: patch.hideBrokenTraps ?? base.hideBrokenTraps,
    hideDiscontinued: patch.hideDiscontinued ?? base.hideDiscontinued,
    hidePrivacyCaveats: patch.hidePrivacyCaveats ?? base.hidePrivacyCaveats,
    offlineMode: patch.offlineMode ?? base.offlineMode,
    priceCeiling: patch.priceCeiling ?? base.priceCeiling,
    groupBy: patch.groupBy ?? base.groupBy,
    sortBy: patch.sortBy ?? base.sortBy,
    autoFailoverOn429: patch.autoFailoverOn429 ?? base.autoFailoverOn429,
    pinnedModels: patch.pinnedModels !== undefined ? [...patch.pinnedModels] : [...base.pinnedModels],
    blockedProviders:
      patch.blockedProviders !== undefined ? [...patch.blockedProviders] : [...base.blockedProviders],
  };
}

export function parseDefaultModel(raw: unknown): ZeroDefaultModel | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const { providerID, modelID, variant } = raw;
  if (
    typeof providerID !== "string" ||
    providerID.trim().length === 0 ||
    typeof modelID !== "string" ||
    modelID.trim().length === 0
  ) {
    return undefined;
  }
  return {
    providerID: providerID.trim(),
    modelID: modelID.trim(),
    ...(typeof variant === "string" && variant.trim().length > 0 ? { variant: variant.trim() } : {}),
  };
}

export function parseCooldownEntry(raw: unknown): CooldownEntry | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const { key, providerID, modelID, reason, startedAt, expiresAt, hitCount, statusCode } = raw;
  if (
    typeof key !== "string" ||
    typeof providerID !== "string" ||
    typeof modelID !== "string" ||
    typeof reason !== "string" ||
    typeof startedAt !== "number" ||
    !Number.isFinite(startedAt) ||
    typeof expiresAt !== "number" ||
    !Number.isFinite(expiresAt) ||
    typeof hitCount !== "number" ||
    !Number.isFinite(hitCount)
  ) {
    return undefined;
  }
  return {
    key,
    providerID,
    modelID,
    reason,
    ...(typeof statusCode === "number" && Number.isFinite(statusCode) ? { statusCode } : {}),
    startedAt,
    expiresAt,
    hitCount,
  };
}

export function parseFailoverEvents(raw: unknown): FailoverEvent[] {
  if (!Array.isArray(raw)) {
    return [];
  }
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
      action,
      credentialID,
    } = item;
    if (
      typeof id === "string" &&
      typeof timestamp === "number" &&
      Number.isFinite(timestamp) &&
      typeof fromProviderID === "string" &&
      typeof fromModelID === "string" &&
      typeof toProviderID === "string" &&
      typeof toModelID === "string" &&
      typeof reason === "string" &&
      typeof familyID === "string"
    ) {
      const parsedAction: FailoverAction | undefined =
        action === "switch_model" || action === "rotate_credential" ? action : undefined;
      events.push({
        id,
        timestamp,
        ...(typeof sessionID === "string" ? { sessionID } : {}),
        fromProviderID,
        fromModelID,
        toProviderID,
        toModelID,
        reason,
        ...(typeof statusCode === "number" && Number.isFinite(statusCode) ? { statusCode } : {}),
        familyID,
        ...(parsedAction !== undefined ? { action: parsedAction } : {}),
        ...(typeof credentialID === "string" ? { credentialID } : {}),
      });
    }
  }
  return events.slice(-MAX_FAILOVER_EVENTS);
}

function parseCredentialPools(
  raw: unknown,
): Readonly<Record<string, readonly string[]>> | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const pools: Record<string, readonly string[]> = {};
  let count = 0;
  for (const [providerID, value] of Object.entries(raw)) {
    if (!Array.isArray(value)) continue;
    const ids = value.filter(
      (item): item is string => typeof item === "string" && item.trim().length > 0,
    );
    if (ids.length > 0) {
      pools[providerID] = ids;
      count += 1;
    }
  }
  return count > 0 ? pools : undefined;
}

export function parsePluginOptions(raw: unknown): ZeroPluginOptions {
  if (!isRecord(raw)) {
    return {};
  }

  const nestedPolicy = isRecord(raw["policy"]) ? raw["policy"] : undefined;
  // Support both nested `{ policy: { ... } }` and flat `opencode.json` plugin options.
  const combinedPolicyRaw: Record<string, unknown> = {
    ...raw,
    ...(nestedPolicy ?? {}),
  };
  const policySeed = parsePolicy(combinedPolicyRaw, DEFAULT_ZERO_POLICY);
  const defaultModel = parseDefaultModel(raw["defaultModel"]);
  const credentialPools = parseCredentialPools(raw["credentialPools"]);

  const registryUrl =
    typeof raw["registryUrl"] === "string" && raw["registryUrl"].trim().length > 0
      ? raw["registryUrl"].trim()
      : undefined;
  const providersUrl =
    typeof raw["providersUrl"] === "string" && raw["providersUrl"].trim().length > 0
      ? raw["providersUrl"].trim()
      : undefined;
  const familiesUrl =
    typeof raw["familiesUrl"] === "string" && raw["familiesUrl"].trim().length > 0
      ? raw["familiesUrl"].trim()
      : undefined;
  const offlineMode = typeof raw["offlineMode"] === "boolean" ? raw["offlineMode"] : undefined;
  const autoSyncOnBoot =
    typeof raw["autoSyncOnBoot"] === "boolean" ? raw["autoSyncOnBoot"] : undefined;
  const defaultCooldownMs =
    typeof raw["defaultCooldownMs"] === "number" &&
    Number.isFinite(raw["defaultCooldownMs"]) &&
    raw["defaultCooldownMs"] > 0
      ? raw["defaultCooldownMs"]
      : undefined;

  return {
    policy: policySeed,
    ...(defaultModel !== undefined ? { defaultModel } : {}),
    ...(registryUrl !== undefined ? { registryUrl } : {}),
    ...(providersUrl !== undefined ? { providersUrl } : {}),
    ...(familiesUrl !== undefined ? { familiesUrl } : {}),
    ...(offlineMode !== undefined ? { offlineMode } : {}),
    ...(autoSyncOnBoot !== undefined ? { autoSyncOnBoot } : {}),
    ...(defaultCooldownMs !== undefined ? { defaultCooldownMs } : {}),
    ...(credentialPools !== undefined ? { credentialPools } : {}),
  };
}

export class PolicyStore {
  private readonly storage: ZeroStorageAdapter;
  private readonly options: ZeroPluginOptions;
  private policy: ZeroPolicy;
  private defaultModel: ZeroDefaultModel | undefined;

  constructor(storage: ZeroStorageAdapter, rawOptions?: unknown) {
    this.storage = storage;
    this.options = parsePluginOptions(rawOptions);
    this.policy = parsePolicy(this.options.policy, DEFAULT_ZERO_POLICY);
    if (this.options.offlineMode !== undefined) {
      this.policy = { ...this.policy, offlineMode: this.options.offlineMode };
    }
    this.defaultModel = this.options.defaultModel;
  }

  async hydrate(): Promise<{
    readonly policy: ZeroPolicy;
    readonly defaultModel?: ZeroDefaultModel | undefined;
    readonly options: ZeroPluginOptions;
  }> {
    const [storedPolicy, storedDefault] = await Promise.all([
      this.storage.get(KEY_POLICY),
      this.storage.get(KEY_DEFAULT_MODEL),
    ]);

    if (storedPolicy !== undefined) {
      this.policy = parsePolicy(storedPolicy, this.policy);
    }

    const parsedDefault = parseDefaultModel(storedDefault);
    if (parsedDefault !== undefined) {
      this.defaultModel = parsedDefault;
    }

    return {
      policy: this.policy,
      ...(this.defaultModel !== undefined ? { defaultModel: this.defaultModel } : {}),
      options: this.options,
    };
  }

  getPolicy(): ZeroPolicy {
    return this.policy;
  }

  getOptions(): ZeroPluginOptions {
    return this.options;
  }

  getDefaultModel(): ZeroDefaultModel | undefined {
    return this.defaultModel;
  }

  async setPolicy(patch: ZeroPolicyPatch): Promise<ZeroPolicy> {
    this.policy = mergePolicy(this.policy, patch);
    await this.storage.set(KEY_POLICY, toStorageJson(this.policy));
    return this.policy;
  }

  async setDefaultModel(model: ZeroDefaultModel): Promise<ZeroDefaultModel> {
    this.defaultModel = {
      providerID: model.providerID,
      modelID: model.modelID,
      ...(model.variant !== undefined ? { variant: model.variant } : {}),
    };
    await this.storage.set(KEY_DEFAULT_MODEL, toStorageJson(this.defaultModel));
    return this.defaultModel;
  }

  async clearDefaultModel(): Promise<void> {
    this.defaultModel = undefined;
    await this.storage.remove(KEY_DEFAULT_MODEL);
  }
}
