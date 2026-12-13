import type { Plugin } from "@opencode/plugin";
import {
  buildCatalogKey,
  isZeroTierEntry,
  selectFailoverCandidate,
} from "../shared/catalog.ts";
import type {
  CatalogEntry,
  CooldownEntry,
  FailoverEvent,
  ZeroPolicy,
} from "../shared/types.ts";
import {
  KEY_FAILOVERS,
  MAX_FAILOVER_EVENTS,
  parseCooldownEntry,
  parseFailoverEvents,
  PREFIX_COOLDOWN,
  toStorageJson,
  type ZeroStorageAdapter,
} from "./policy-store.ts";

export const MAX_COOLDOWN_ENTRIES = 512;
export const DEFAULT_COOLDOWN_MS = 60_000;
export const MAX_COOLDOWN_MS = 3_600_000;
export const MIN_COOLDOWN_MS = 1_000;
const MAX_RECENT_HTTP_TURNS = 64;

export const FAILOVER_STATUS_CODES: readonly number[] = [429, 503, 402, 403];
const FAILOVER_STATUS_SET = new Set<number>(FAILOVER_STATUS_CODES);

type CredentialActivateInput = Parameters<Plugin.Context["credential"]["activate"]>[0];
type SessionSwitchModelInput = Parameters<Plugin.Context["session"]["switchModel"]>[0];

export interface FailoverHttpResponseInput {
  readonly sessionID: string;
  readonly model: {
    readonly providerID: string;
    readonly id: string;
  };
  readonly response: {
    readonly status: number;
    readonly headers?: {
      readonly get: (name: string) => string | null;
    } | undefined;
  };
}

export interface FailoverRetryInput {
  readonly sessionID: string;
  readonly model: {
    readonly providerID: string;
    readonly id: string;
  };
  readonly error: {
    readonly status?: number | undefined;
    readonly message?: string | undefined;
    readonly retryAfterMs?: number | undefined;
  };
}

export interface CredentialAdapter {
  readonly activate: (input: CredentialActivateInput) => Promise<void>;
}

export interface IntegrationConnectionSummary {
  readonly type: string;
  readonly id?: string | undefined;
}

export interface IntegrationAdapter {
  readonly list?: () => Promise<{
    readonly data: ReadonlyArray<{
      readonly id: string;
      readonly connections: ReadonlyArray<IntegrationConnectionSummary>;
    }>;
  }>;
  readonly get?: (input: { readonly integrationID: string }) => Promise<{
    readonly data: {
      readonly id: string;
      readonly connections: ReadonlyArray<IntegrationConnectionSummary>;
    };
  }>;
  readonly connection?: {
    readonly active?: (integrationID: string) => Promise<IntegrationConnectionSummary | undefined>;
  };
}

export interface SessionSwitchAdapter {
  readonly switchModel: (input: SessionSwitchModelInput) => Promise<void>;
}

export interface FailoverRequest {
  readonly sessionID?: string | undefined;
  readonly fromProviderID: string;
  readonly fromModelID: string;
  readonly reason: string;
  readonly statusCode?: number | undefined;
  readonly cooldownMs?: number | undefined;
  readonly now?: number | undefined;
}

export interface FailoverOutcome {
  readonly switched: boolean;
  readonly rotatedCredential?: boolean | undefined;
  readonly event: FailoverEvent;
}

export interface FailoverEngineDeps {
  readonly storage: ZeroStorageAdapter;
  readonly session: SessionSwitchAdapter;
  readonly credential?: CredentialAdapter | undefined;
  readonly integration?: IntegrationAdapter | undefined;
  readonly getPolicy: () => ZeroPolicy;
  readonly getCatalogEntries: () => readonly CatalogEntry[];
  readonly getCredentialPools?: () => Readonly<Record<string, readonly string[]>> | undefined;
  readonly defaultCooldownMs?: number | undefined;
  readonly cooldownStore?: CooldownStore | undefined;
  readonly onFailover?: ((outcome: FailoverOutcome, reasonTag: string) => Promise<void>) | undefined;
}

export function isFailoverStatusCode(status?: number): boolean {
  return status !== undefined && FAILOVER_STATUS_SET.has(status);
}

export function parseRetryAfterMs(headerValue: string | null | undefined, now = Date.now()): number | undefined {
  if (headerValue === null || headerValue === undefined) {
    return undefined;
  }
  const trimmed = headerValue.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(MAX_COOLDOWN_MS, Math.max(MIN_COOLDOWN_MS, Math.round(seconds * 1_000)));
  }

  const timestamp = Date.parse(trimmed);
  if (!Number.isNaN(timestamp)) {
    const delta = timestamp - now;
    if (delta > 0) {
      return Math.min(MAX_COOLDOWN_MS, Math.max(MIN_COOLDOWN_MS, delta));
    }
  }

  return undefined;
}

export function computeStatusCooldownMs(
  statusCode: number | undefined,
  hitCount: number,
  explicitMs?: number,
  defaultCooldownMs = DEFAULT_COOLDOWN_MS,
): number {
  if (explicitMs !== undefined && Number.isFinite(explicitMs) && explicitMs > 0) {
    return Math.min(MAX_COOLDOWN_MS, Math.max(MIN_COOLDOWN_MS, Math.round(explicitMs)));
  }

  let base = defaultCooldownMs;
  if (statusCode === 503) {
    base = Math.min(defaultCooldownMs, 30_000);
  } else if (statusCode === 402) {
    base = Math.max(defaultCooldownMs, 300_000);
  } else if (statusCode === 403) {
    base = Math.max(defaultCooldownMs, 600_000);
  }

  const exponent = Math.max(0, Math.min(4, hitCount - 1));
  return Math.min(MAX_COOLDOWN_MS, base * 2 ** exponent);
}

function setBoundedLru<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): K[] {
  const evicted: K[] = [];
  if (map.has(key)) {
    map.delete(key);
  }
  while (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
    evicted.push(oldest);
  }
  map.set(key, value);
  return evicted;
}

export class CooldownStore {
  private readonly storage: ZeroStorageAdapter;
  private readonly maxEntries: number;
  private readonly entries = new Map<string, CooldownEntry>();
  private readonly credentialExpiries = new Map<string, number>();

  constructor(storage: ZeroStorageAdapter, maxEntries = MAX_COOLDOWN_ENTRIES) {
    this.storage = storage;
    this.maxEntries = Math.max(1, maxEntries);
  }

  async hydrate(now = Date.now()): Promise<void> {
    const scanned = await this.storage.scan({
      prefix: PREFIX_COOLDOWN,
      limit: this.maxEntries,
    });
    for (const row of scanned.entries) {
      const parsed = parseCooldownEntry(row.value);
      if (parsed === undefined || parsed.expiresAt <= now) {
        await this.storage.remove(row.key);
      } else {
        setBoundedLru(this.entries, parsed.key, parsed, this.maxEntries);
      }
    }
  }

  get(key: string, now = Date.now()): CooldownEntry | undefined {
    const existing = this.entries.get(key);
    if (existing === undefined) {
      return undefined;
    }
    if (existing.expiresAt <= now) {
      this.entries.delete(key);
      return undefined;
    }
    // Refresh LRU recency on active read.
    this.entries.delete(key);
    this.entries.set(key, existing);
    return existing;
  }

  size(): number {
    return this.entries.size;
  }

  prune(now = Date.now()): CooldownEntry[] {
    const active: CooldownEntry[] = [];
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(key);
      } else {
        active.push(entry);
      }
    }
    for (const [credKey, expiresAt] of this.credentialExpiries) {
      if (expiresAt <= now) {
        this.credentialExpiries.delete(credKey);
      }
    }
    return active;
  }

  async record(params: {
    readonly providerID: string;
    readonly modelID: string;
    readonly reason: string;
    readonly statusCode?: number | undefined;
    readonly durationMs: number;
    readonly now?: number | undefined;
  }): Promise<CooldownEntry> {
    const now = params.now ?? Date.now();
    this.prune(now);

    const key = buildCatalogKey(params.providerID, params.modelID);
    const prev = this.entries.get(key);
    const entry: CooldownEntry = {
      key,
      providerID: params.providerID,
      modelID: params.modelID,
      reason: params.reason,
      ...(params.statusCode !== undefined ? { statusCode: params.statusCode } : {}),
      startedAt: now,
      expiresAt: now + params.durationMs,
      hitCount: (prev?.hitCount ?? 0) + 1,
    };

    const evicted = setBoundedLru(this.entries, key, entry, this.maxEntries);
    for (const evictedKey of evicted) {
      await this.storage.remove(`${PREFIX_COOLDOWN}${evictedKey}`);
    }
    await this.storage.set(`${PREFIX_COOLDOWN}${key}`, toStorageJson(entry));
    return entry;
  }

  markCredentialCooldown(
    providerID: string,
    credentialID: string,
    durationMs: number,
    now = Date.now(),
  ): void {
    const key = `${providerID}:${credentialID}`;
    setBoundedLru(this.credentialExpiries, key, now + durationMs, this.maxEntries);
  }

  isCredentialInCooldown(providerID: string, credentialID: string, now = Date.now()): boolean {
    const key = `${providerID}:${credentialID}`;
    const expiresAt = this.credentialExpiries.get(key);
    if (expiresAt === undefined) {
      return false;
    }
    if (expiresAt <= now) {
      this.credentialExpiries.delete(key);
      return false;
    }
    return true;
  }

  async clear(target: {
    readonly key?: string | undefined;
    readonly providerID?: string | undefined;
    readonly modelID?: string | undefined;
    readonly all?: boolean | undefined;
  }): Promise<{ readonly clearedCount: number; readonly remainingCooldowns: CooldownEntry[] } | null> {
    let clearedCount = 0;
    if (target.all === true) {
      const keys = Array.from(this.entries.keys());
      this.entries.clear();
      this.credentialExpiries.clear();
      for (const key of keys) {
        await this.storage.remove(`${PREFIX_COOLDOWN}${key}`);
        clearedCount += 1;
      }
      return { clearedCount, remainingCooldowns: [] };
    }

    const targetKey =
      target.key ??
      (target.providerID !== undefined && target.modelID !== undefined
        ? buildCatalogKey(target.providerID, target.modelID)
        : undefined);
    if (targetKey === undefined) {
      return null;
    }

    if (this.entries.delete(targetKey)) {
      clearedCount = 1;
    }
    await this.storage.remove(`${PREFIX_COOLDOWN}${targetKey}`);
    return {
      clearedCount,
      remainingCooldowns: this.prune(),
    };
  }
}

export class FailoverEngine {
  private readonly storage: ZeroStorageAdapter;
  private readonly session: SessionSwitchAdapter;
  private readonly credential: CredentialAdapter | undefined;
  private readonly integration: IntegrationAdapter | undefined;
  private readonly getPolicy: () => ZeroPolicy;
  private readonly getCatalogEntries: () => readonly CatalogEntry[];
  private readonly getCredentialPools:
    | (() => Readonly<Record<string, readonly string[]>> | undefined)
    | undefined;
  private readonly defaultCooldownMs: number;
  private readonly cooldownStore: CooldownStore;
  private readonly onFailover:
    | ((outcome: FailoverOutcome, reasonTag: string) => Promise<void>)
    | undefined;

  private recentFailovers: FailoverEvent[] = [];
  private readonly activeCredentialByProvider = new Map<string, string>();
  private readonly recentHttpFailovers = new Map<string, number>();

  constructor(deps: FailoverEngineDeps) {
    this.storage = deps.storage;
    this.session = deps.session;
    this.credential = deps.credential;
    this.integration = deps.integration;
    this.getPolicy = deps.getPolicy;
    this.getCatalogEntries = deps.getCatalogEntries;
    this.getCredentialPools = deps.getCredentialPools;
    this.defaultCooldownMs = deps.defaultCooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.cooldownStore = deps.cooldownStore ?? new CooldownStore(deps.storage, MAX_COOLDOWN_ENTRIES);
    this.onFailover = deps.onFailover;
  }

  getCooldownStore(): CooldownStore {
    return this.cooldownStore;
  }

  getRecentFailovers(): readonly FailoverEvent[] {
    return [...this.recentFailovers];
  }

  async hydrate(now = Date.now()): Promise<void> {
    await this.cooldownStore.hydrate(now);
    this.recentFailovers = parseFailoverEvents(await this.storage.get(KEY_FAILOVERS));
  }

  private async discoverCredentials(providerID: string): Promise<{
    readonly all: readonly string[];
    readonly active?: string | undefined;
  }> {
    const configuredPools = this.getCredentialPools?.();
    const configured = configuredPools?.[providerID];
    const discovered = new Set<string>(configured ?? []);
    let active: string | undefined = this.activeCredentialByProvider.get(providerID);

    if (this.integration?.connection?.active !== undefined) {
      try {
        const activeConn = await this.integration.connection.active(providerID);
        if (activeConn !== undefined && activeConn.type === "credential" && typeof activeConn.id === "string") {
          active = activeConn.id;
          discovered.add(activeConn.id);
        }
      } catch (error) {
        console.warn(`[@agyis-labs/opencode-zero] Active connection lookup failed for ${providerID}:`, error);
      }
    }

    if (this.integration?.get !== undefined) {
      try {
        const result = await this.integration.get({ integrationID: providerID });
        for (const conn of result.data.connections) {
          if (conn.type === "credential" && typeof conn.id === "string") {
            discovered.add(conn.id);
          }
        }
      } catch (error) {
        console.warn(`[@agyis-labs/opencode-zero] Integration lookup failed for ${providerID}:`, error);
      }
    } else if (this.integration?.list !== undefined) {
      try {
        const result = await this.integration.list();
        const found = result.data.find((item) => item.id === providerID);
        if (found !== undefined) {
          for (const conn of found.connections) {
            if (conn.type === "credential" && typeof conn.id === "string") {
              discovered.add(conn.id);
            }
          }
        }
      } catch (error) {
        console.warn(`[@agyis-labs/opencode-zero] Integration list lookup failed:`, error);
      }
    }

    const all = Array.from(discovered);
    if (active === undefined && all.length > 0) {
      active = all[0];
    }
    return { all, ...(active !== undefined ? { active } : {}) };
  }

  private async tryRotateCredential(params: {
    readonly providerID: string;
    readonly modelID: string;
    readonly familyID: string;
    readonly sessionID?: string | undefined;
    readonly reason: string;
    readonly statusCode?: number | undefined;
    readonly cooldownMs: number;
    readonly now: number;
  }): Promise<FailoverOutcome | null> {
    if (this.credential === undefined) {
      return null;
    }

    const { all, active } = await this.discoverCredentials(params.providerID);
    if (all.length < 2) {
      return null;
    }

    if (active !== undefined) {
      this.cooldownStore.markCredentialCooldown(
        params.providerID,
        active,
        params.cooldownMs,
        params.now,
      );
    }

    const nextCredentialID = all.find(
      (id) =>
        id !== active &&
        !this.cooldownStore.isCredentialInCooldown(params.providerID, id, params.now),
    );
    if (nextCredentialID === undefined) {
      return null;
    }

    await this.credential.activate({
      credentialID: nextCredentialID as CredentialActivateInput["credentialID"],
    });
    setBoundedLru(
      this.activeCredentialByProvider,
      params.providerID,
      nextCredentialID,
      MAX_COOLDOWN_ENTRIES,
    );

    const event: FailoverEvent = {
      id: `fo_${params.now}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: params.now,
      ...(params.sessionID !== undefined ? { sessionID: params.sessionID } : {}),
      fromProviderID: params.providerID,
      fromModelID: params.modelID,
      toProviderID: params.providerID,
      toModelID: params.modelID,
      reason: params.reason,
      ...(params.statusCode !== undefined ? { statusCode: params.statusCode } : {}),
      familyID: params.familyID,
      action: "rotate_credential",
      credentialID: nextCredentialID,
    };

    await this.recordFailoverEvent(event);
    return {
      switched: true,
      rotatedCredential: true,
      event,
    };
  }

  private async recordFailoverEvent(event: FailoverEvent): Promise<void> {
    this.recentFailovers = [...this.recentFailovers.slice(-(MAX_FAILOVER_EVENTS - 1)), event];
    await this.storage.set(KEY_FAILOVERS, toStorageJson(this.recentFailovers));
  }

  async failover(request: FailoverRequest): Promise<FailoverOutcome | null> {
    const now = request.now ?? Date.now();
    const policy = this.getPolicy();
    const fromKey = buildCatalogKey(request.fromProviderID, request.fromModelID);
    const catalogEntries = this.getCatalogEntries();
    const sourceEntry = catalogEntries.find((entry) => entry.key === fromKey);
    const prevCooldown = this.cooldownStore.get(fromKey, now);
    const hitCount = (prevCooldown?.hitCount ?? 0) + 1;
    const durationMs = computeStatusCooldownMs(
      request.statusCode,
      hitCount,
      request.cooldownMs,
      this.defaultCooldownMs,
    );

    // Try sanctioned multi-account credential rotation first on rate limit / quota errors
    // before cooling down the model globally and switching models.
    const rotated = await this.tryRotateCredential({
      providerID: request.fromProviderID,
      modelID: request.fromModelID,
      familyID: sourceEntry?.familyID ?? request.fromModelID,
      sessionID: request.sessionID,
      reason: request.reason,
      statusCode: request.statusCode,
      cooldownMs: durationMs,
      now,
    });
    if (rotated !== null) {
      return rotated;
    }

    await this.cooldownStore.record({
      providerID: request.fromProviderID,
      modelID: request.fromModelID,
      reason: request.reason,
      statusCode: request.statusCode,
      durationMs,
      now,
    });

    const cooldownKeys = new Set(this.cooldownStore.prune(now).map((entry) => entry.key));
    const strictZero =
      sourceEntry === undefined || isZeroTierEntry(sourceEntry) || policy.hideBillable;

    const candidate = selectFailoverCandidate(catalogEntries, fromKey, cooldownKeys, {
      strictZero,
      blockedProviders: policy.blockedProviders,
    });
    if (candidate === null) {
      return null;
    }

    // Defense-in-depth invariant: NEVER escalate $0 -> paid/low_cost.
    if ((sourceEntry === undefined || isZeroTierEntry(sourceEntry)) && !isZeroTierEntry(candidate)) {
      return null;
    }

    const event: FailoverEvent = {
      id: `fo_${now}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: now,
      ...(request.sessionID !== undefined ? { sessionID: request.sessionID } : {}),
      fromProviderID: request.fromProviderID,
      fromModelID: request.fromModelID,
      toProviderID: candidate.providerID,
      toModelID: candidate.modelID,
      reason: request.reason,
      ...(request.statusCode !== undefined ? { statusCode: request.statusCode } : {}),
      familyID: candidate.familyID,
      action: "switch_model",
    };

    await this.recordFailoverEvent(event);

    let switched = false;
    if (request.sessionID !== undefined) {
      await this.session.switchModel({
        sessionID: request.sessionID as SessionSwitchModelInput["sessionID"],
        model: {
          id: candidate.modelID as SessionSwitchModelInput["model"]["id"],
          providerID: candidate.providerID as SessionSwitchModelInput["model"]["providerID"],
        },
      });
      switched = true;
    }

    return { switched, event };
  }

  async handleHttpResponse(input: FailoverHttpResponseInput): Promise<FailoverOutcome | null> {
    const policy = this.getPolicy();
    if (!policy.autoFailoverOn429) {
      return null;
    }
    const status = input.response.status;
    if (!isFailoverStatusCode(status)) {
      return null;
    }

    const now = Date.now();
    const sessionID = String(input.sessionID);
    const providerID = String(input.model.providerID);
    const modelID = String(input.model.id);
    const retryAfterMs = parseRetryAfterMs(input.response.headers?.get("retry-after"), now);

    const outcome = await this.failover({
      sessionID,
      fromProviderID: providerID,
      fromModelID: modelID,
      reason: `http_${status}_response`,
      statusCode: status,
      cooldownMs: retryAfterMs,
      now,
    });

    if (outcome !== null) {
      const turnKey = `${sessionID}:${providerID}/${modelID}`;
      setBoundedLru(this.recentHttpFailovers, turnKey, now, MAX_RECENT_HTTP_TURNS);
      await this.onFailover?.(outcome, `auto_failover_${status}`);
    }
    return outcome;
  }

  async handleRetry(input: FailoverRetryInput): Promise<FailoverOutcome | null> {
    const policy = this.getPolicy();
    if (!policy.autoFailoverOn429) {
      return null;
    }
    const status = input.error.status;
    if (!isFailoverStatusCode(status)) {
      return null;
    }

    const sessionID = String(input.sessionID);
    const providerID = String(input.model.providerID);
    const modelID = String(input.model.id);
    const turnKey = `${sessionID}:${providerID}/${modelID}`;

    // If http.response already handled this exact failed request immediately prior, consume dedupe marker.
    const recentTs = this.recentHttpFailovers.get(turnKey);
    if (recentTs !== undefined && Date.now() - recentTs < 2_000) {
      this.recentHttpFailovers.delete(turnKey);
      return null;
    }

    const outcome = await this.failover({
      sessionID,
      fromProviderID: providerID,
      fromModelID: modelID,
      reason: input.error.message || `http_${status}_retry`,
      statusCode: status,
      cooldownMs: input.error.retryAfterMs,
    });

    if (outcome !== null) {
      await this.onFailover?.(outcome, `auto_failover_${status}`);
    }
    return outcome;
  }
}
