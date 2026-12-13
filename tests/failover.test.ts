import { describe, expect, test } from "bun:test";
import type { Schema } from "effect";
import {
  computeStatusCooldownMs,
  CooldownStore,
  DEFAULT_COOLDOWN_MS,
  FAILOVER_STATUS_CODES,
  FailoverEngine,
  isFailoverStatusCode,
  MAX_COOLDOWN_ENTRIES,
  MAX_COOLDOWN_MS,
  MIN_COOLDOWN_MS,
  parseRetryAfterMs,
} from "../src/server/failover.ts";
import {
  KEY_FAILOVERS,
  PREFIX_COOLDOWN,
  type ZeroStorageAdapter,
} from "../src/server/policy-store.ts";
import { normalizeCatalogEntry, selectFailoverCandidate } from "../src/shared/catalog.ts";
import {
  DEFAULT_ZERO_POLICY,
  type CatalogEntry,
  type RawModelInput,
  type ZeroPolicy,
} from "../src/shared/types.ts";

function createMemoryStorage(initial?: Record<string, Schema.Json>): ZeroStorageAdapter & {
  readonly data: Map<string, Schema.Json>;
} {
  const data = new Map<string, Schema.Json>(Object.entries(initial ?? {}));
  return {
    data,
    async get(key: string) {
      return data.get(key);
    },
    async set(key: string, value: Schema.Json) {
      data.set(key, value);
    },
    async remove(key: string) {
      data.delete(key);
    },
    async scan(options?: { readonly prefix?: string; readonly limit?: number }) {
      const prefix = options?.prefix ?? "";
      const limit = options?.limit ?? Number.POSITIVE_INFINITY;
      const entries: Array<{ readonly key: string; readonly value: Schema.Json }> = [];
      for (const [key, value] of data) {
        if (key.startsWith(prefix)) {
          entries.push({ key, value });
          if (entries.length >= limit) break;
        }
      }
      return { entries };
    },
  };
}

function makeEntry(raw: RawModelInput, policy: ZeroPolicy = DEFAULT_ZERO_POLICY): CatalogEntry {
  return normalizeCatalogEntry(raw, policy);
}

describe("Pillar 3: Bounded LRU/TTL CooldownStore & Status Backoff", () => {
  test("enforces bounded LRU eviction, recency refresh, TTL expiry, and storage sync", async () => {
    expect(MAX_COOLDOWN_ENTRIES).toBe(512);
    const storage = createMemoryStorage();
    const store = new CooldownStore(storage, 3);
    const t0 = 1_000_000;

    await store.record({ providerID: "p1", modelID: "m1", reason: "http_429", statusCode: 429, durationMs: 60_000, now: t0 });
    await store.record({ providerID: "p2", modelID: "m2", reason: "http_503", statusCode: 503, durationMs: 60_000, now: t0 + 1 });
    await store.record({ providerID: "p3", modelID: "m3", reason: "http_402", statusCode: 402, durationMs: 60_000, now: t0 + 2 });
    expect(store.size()).toBe(3);

    // Touch p1/m1 so p2/m2 becomes the LRU victim
    expect(store.get("p1/m1", t0 + 3)?.hitCount).toBe(1);

    await store.record({ providerID: "p4", modelID: "m4", reason: "http_403", statusCode: 403, durationMs: 60_000, now: t0 + 4 });
    expect(store.size()).toBe(3);
    expect(store.get("p2/m2", t0 + 5)).toBeUndefined();
    expect(storage.data.has(`${PREFIX_COOLDOWN}p2/m2`)).toBe(false);
    expect(store.get("p1/m1", t0 + 5)).toBeDefined();

    // Repeat hit increments hitCount
    const hit2 = await store.record({ providerID: "p1", modelID: "m1", reason: "http_429", statusCode: 429, durationMs: 120_000, now: t0 + 10 });
    expect(hit2.hitCount).toBe(2);

    // TTL expiration prunes expired entries
    expect(store.get("p3/m3", t0 + 70_000)).toBeUndefined();
    expect(store.prune(t0 + 70_000).map((e) => e.key)).toEqual(["p1/m1"]);

    // Hydrate prunes expired entries from storage
    const freshStore = new CooldownStore(storage, 10);
    await freshStore.hydrate(t0 + 70_000);
    expect(freshStore.size()).toBe(1);
    expect(storage.data.has(`${PREFIX_COOLDOWN}p3/m3`)).toBe(false);

    // Clear specific, invalid, and all
    expect(await freshStore.clear({})).toBeNull();
    const clearedOne = await freshStore.clear({ providerID: "p1", modelID: "m1" });
    expect(clearedOne?.clearedCount).toBe(1);
    expect(freshStore.size()).toBe(0);

    await freshStore.record({ providerID: "p5", modelID: "m5", reason: "http_429", durationMs: 60_000, now: t0 });
    const clearedAll = await freshStore.clear({ all: true });
    expect(clearedAll?.clearedCount).toBe(1);
    expect(clearedAll?.remainingCooldowns).toEqual([]);
  });

  test("parses Retry-After headers and computes status-specific exponential backoff", () => {
    expect(FAILOVER_STATUS_CODES).toEqual([429, 503, 402, 403]);
    expect(isFailoverStatusCode(429)).toBe(true);
    expect(isFailoverStatusCode(503)).toBe(true);
    expect(isFailoverStatusCode(402)).toBe(true);
    expect(isFailoverStatusCode(403)).toBe(true);
    expect(isFailoverStatusCode(200)).toBe(false);
    expect(isFailoverStatusCode(500)).toBe(false);

    const now = Date.UTC(2026, 5, 1, 12, 0, 0);
    expect(parseRetryAfterMs("45", now)).toBe(45_000);
    expect(parseRetryAfterMs("0", now)).toBe(MIN_COOLDOWN_MS);
    expect(parseRetryAfterMs("-5", now)).toBeUndefined();
    expect(computeStatusCooldownMs(429, 1, parseRetryAfterMs("-5", now), DEFAULT_COOLDOWN_MS)).toBe(
      DEFAULT_COOLDOWN_MS,
    );
    expect(parseRetryAfterMs("999999", now)).toBe(MAX_COOLDOWN_MS);
    expect(parseRetryAfterMs(new Date(now + 90_000).toUTCString(), now)).toBe(90_000);
    expect(parseRetryAfterMs(new Date(now).toUTCString(), now)).toBeUndefined();
    expect(
      computeStatusCooldownMs(
        429,
        1,
        parseRetryAfterMs(new Date(now).toUTCString(), now),
        DEFAULT_COOLDOWN_MS,
      ),
    ).toBe(DEFAULT_COOLDOWN_MS);
    expect(parseRetryAfterMs(null, now)).toBeUndefined();

    expect(computeStatusCooldownMs(429, 1, undefined, DEFAULT_COOLDOWN_MS)).toBe(60_000);
    expect(computeStatusCooldownMs(429, 2, undefined, DEFAULT_COOLDOWN_MS)).toBe(120_000);
    expect(computeStatusCooldownMs(503, 1, undefined, DEFAULT_COOLDOWN_MS)).toBe(30_000);
    expect(computeStatusCooldownMs(402, 1, undefined, DEFAULT_COOLDOWN_MS)).toBe(300_000);
    expect(computeStatusCooldownMs(403, 1, undefined, DEFAULT_COOLDOWN_MS)).toBe(600_000);
    expect(computeStatusCooldownMs(429, 1, 15_000)).toBe(15_000);
  });
});

describe("Pillar 3: Credential Rotation, Session Family Failover & HTTP/Retry Hooks", () => {
  test("rotates credentials via ctx.credential.activate before falling over to another model", async () => {
    const storage = createMemoryStorage();
    const activatedCredentials: string[] = [];
    const switchedModels: Array<{ readonly sessionID: string; readonly providerID: string; readonly id: string }> = [];

    const catalog = [
      makeEntry({
        providerID: "groq",
        id: "qwen-3-32b",
        family: "qwen-3-32b",
        cost: [{ input: 0, output: 0 }],
        supportsTools: true,
      }),
      makeEntry({
        providerID: "cerebras",
        id: "qwen-3-32b",
        family: "qwen-3-32b",
        cost: [{ input: 0, output: 0 }],
        supportsTools: true,
      }),
    ];

    let activeCred = "cred-groq-1";
    const engine = new FailoverEngine({
      storage,
      session: {
        switchModel: async (input) => {
          switchedModels.push({
            sessionID: String(input.sessionID),
            providerID: String(input.model.providerID),
            id: String(input.model.id),
          });
        },
      },
      credential: {
        activate: async (input) => {
          activeCred = String(input.credentialID);
          activatedCredentials.push(activeCred);
        },
      },
      integration: {
        connection: {
          active: async () => ({ type: "credential", id: activeCred }),
        },
        get: async () => ({
          data: {
            id: "groq",
            connections: [
              { type: "credential", id: "cred-groq-1" },
              { type: "credential", id: "cred-groq-2" },
            ],
          },
        }),
      },
      getPolicy: () => DEFAULT_ZERO_POLICY,
      getCatalogEntries: () => catalog,
    });

    const t0 = 2_000_000;
    // First 429 rotates cred-groq-1 -> cred-groq-2 without switching models
    const first = await engine.failover({
      sessionID: "sess-1",
      fromProviderID: "groq",
      fromModelID: "qwen-3-32b",
      reason: "http_429_response",
      statusCode: 429,
      now: t0,
    });
    expect(first).not.toBeNull();
    expect(first?.rotatedCredential).toBe(true);
    expect(first?.event.action).toBe("rotate_credential");
    expect(first?.event.credentialID).toBe("cred-groq-2");
    expect(activatedCredentials).toEqual(["cred-groq-2"]);
    expect(switchedModels).toEqual([]);

    // Second 429 exhausts all groq credentials -> cools down groq/qwen-3-32b and switches to cerebras/qwen-3-32b
    const second = await engine.failover({
      sessionID: "sess-1",
      fromProviderID: "groq",
      fromModelID: "qwen-3-32b",
      reason: "http_429_response",
      statusCode: 429,
      now: t0 + 100,
    });
    expect(second).not.toBeNull();
    expect(second?.switched).toBe(true);
    expect(second?.event.action).toBe("switch_model");
    expect(second?.event.toProviderID).toBe("cerebras");
    expect(second?.event.toModelID).toBe("qwen-3-32b");
    expect(switchedModels).toEqual([
      { sessionID: "sess-1", providerID: "cerebras", id: "qwen-3-32b" },
    ]);
    expect(storage.data.has(KEY_FAILOVERS)).toBe(true);
  });

  test("handles http.response and retry hooks for 429/503/402/403 and dedupes consecutive http.response + retry", async () => {
    const storage = createMemoryStorage();
    const switched: string[] = [];
    const callbackTags: string[] = [];

    const catalog = [
      makeEntry({ providerID: "p1", id: "m-a", family: "fam-1", cost: [{ input: 0, output: 0 }] }),
      makeEntry({ providerID: "p2", id: "m-b", family: "fam-1", cost: [{ input: 0, output: 0 }] }),
      makeEntry({ providerID: "p3", id: "m-c", family: "fam-1", cost: [{ input: 0, output: 0 }] }),
      makeEntry({ providerID: "p4", id: "m-d", family: "fam-1", cost: [{ input: 0, output: 0 }] }),
      makeEntry({ providerID: "p5", id: "m-e", family: "fam-1", cost: [{ input: 0, output: 0 }] }),
    ];

    let autoFailover = true;
    const engine = new FailoverEngine({
      storage,
      session: {
        switchModel: async (input) => {
          switched.push(`${String(input.model.providerID)}/${String(input.model.id)}`);
        },
      },
      getPolicy: () => ({ ...DEFAULT_ZERO_POLICY, autoFailoverOn429: autoFailover }),
      getCatalogEntries: () => catalog,
      onFailover: async (_outcome, reasonTag) => {
        callbackTags.push(reasonTag);
      },
    });

    // Non-failover status ignored
    const ok200 = await engine.handleHttpResponse({
      sessionID: "sess-h",
      model: { providerID: "p1", id: "m-a" },
      response: { status: 200 },
    });
    expect(ok200).toBeNull();

    // 429 via http.response triggers failover
    const res429 = await engine.handleHttpResponse({
      sessionID: "sess-h",
      model: { providerID: "p1", id: "m-a" },
      response: {
        status: 429,
        headers: { get: (h) => (h.toLowerCase() === "retry-after" ? "30" : null) },
      },
    });
    expect(res429?.switched).toBe(true);
    expect(res429?.event.statusCode).toBe(429);

    // Immediate retry for the same turn is deduped
    const dedupedRetry = await engine.handleRetry({
      sessionID: "sess-h",
      model: { providerID: "p1", id: "m-a" },
      error: { status: 429, message: "rate limited" },
    });
    expect(dedupedRetry).toBeNull();

    // Standalone retry hooks for 503, 402, 403 all trigger failover
    for (const [providerID, id, status] of [
      ["p2", "m-b", 503],
      ["p3", "m-c", 402],
      ["p4", "m-d", 403],
    ] as const) {
      const out = await engine.handleRetry({
        sessionID: "sess-h",
        model: { providerID, id },
        error: { status, message: `status_${status}` },
      });
      expect(out?.switched).toBe(true);
      expect(out?.event.statusCode).toBe(status);
    }

    expect(callbackTags).toEqual([
      "auto_failover_429",
      "auto_failover_503",
      "auto_failover_402",
      "auto_failover_403",
    ]);
    expect(switched.length).toBe(4);

    // When autoFailoverOn429 is disabled, hooks return null
    autoFailover = false;
    const disabledRes = await engine.handleHttpResponse({
      sessionID: "sess-h",
      model: { providerID: "p5", id: "m-e" },
      response: { status: 429 },
    });
    expect(disabledRes).toBeNull();
  });
});

describe("Pillar 3: Strict Zero $0 -> Paid Escalation Proof", () => {
  test("NEVER escalates a $0 model to low_cost, paid, or billable_router even when hideBillable is false", async () => {
    const permissivePolicy: ZeroPolicy = {
      ...DEFAULT_ZERO_POLICY,
      hideBillable: false,
      priceCeiling: "0.50",
    };

    const freeModel = makeEntry(
      {
        providerID: "openrouter",
        id: "qwen/qwen-3-32b:free",
        family: "qwen-3-32b",
        cost: [{ input: 0, output: 0 }],
        supportsTools: true,
      },
      permissivePolicy,
    );
    const lowCostSameFamily = makeEntry(
      {
        providerID: "deepinfra",
        id: "qwen-3-32b",
        family: "qwen-3-32b",
        cost: [{ input: 0.02, output: 0.05 }],
        supportsTools: true,
      },
      permissivePolicy,
    );
    const paidSameFamily = makeEntry(
      {
        providerID: "anthropic",
        id: "qwen-3-32b-pro",
        family: "qwen-3-32b",
        cost: [{ input: 1.0, output: 3.0 }],
        supportsTools: true,
      },
      permissivePolicy,
    );
    const billableRouter = makeEntry(
      {
        providerID: "openrouter",
        id: "auto",
        family: "qwen-3-32b",
        cost: [{ input: 0, output: 0 }],
        supportsTools: true,
      },
      permissivePolicy,
    );

    const catalog = [freeModel, lowCostSameFamily, paidSameFamily, billableRouter];
    expect(lowCostSameFamily.visible).toBe(true);
    expect(paidSameFamily.visible).toBe(true);

    // Direct pure selector proof
    expect(selectFailoverCandidate(catalog, freeModel.key, new Set())).toBeNull();

    // Full FailoverEngine proof
    let switchCalled = false;
    const engine = new FailoverEngine({
      storage: createMemoryStorage(),
      session: {
        switchModel: async () => {
          switchCalled = true;
        },
      },
      getPolicy: () => permissivePolicy,
      getCatalogEntries: () => catalog,
    });

    const outcome = await engine.failover({
      sessionID: "sess-zero-proof",
      fromProviderID: freeModel.providerID,
      fromModelID: freeModel.modelID,
      reason: "http_429_response",
      statusCode: 429,
    });

    expect(outcome).toBeNull();
    expect(switchCalled).toBe(false);
  });
});
