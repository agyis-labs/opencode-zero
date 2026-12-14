import { describe, expect, test } from "bun:test";
import type { Schema } from "effect";
import { ZERO_RPC_ID, ZeroRpc } from "../src/rpc/contract.ts";
import { CooldownStore, FailoverEngine } from "../src/server/failover.ts";
import { PolicyStore, type ZeroStorageAdapter } from "../src/server/policy-store.ts";
import { RegistrySyncManager, type FetchLike } from "../src/server/registry-sync.ts";
import { createZeroRpcHandlers, type ZeroRpcEventEmitter } from "../src/server/rpc-handlers.ts";
import { normalizeCatalogEntry } from "../src/shared/catalog.ts";
import {
  DEFAULT_ZERO_POLICY,
  type CatalogEntry,
  type FailoverEvent,
  type FamilyMeta,
  type ProviderMeta,
  type RawModelInput,
  type ZeroState,
} from "../src/shared/types.ts";

interface StandardValidateResult {
  readonly value?: unknown;
  readonly issues?: readonly unknown[];
}

interface StandardSchemaLike {
  readonly "~standard": {
    readonly validate: (input: unknown) => StandardValidateResult | Promise<StandardValidateResult>;
  };
}

async function validateStandard(schema: unknown, input: unknown): Promise<StandardValidateResult> {
  const std = (schema as StandardSchemaLike)["~standard"];
  return await std.validate(input);
}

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

interface RpcErrorEnvelope {
  readonly __rpcError: true;
  readonly name: string;
  readonly message: string;
  readonly data?: unknown;
}

function isRpcError(value: unknown): value is RpcErrorEnvelope {
  return typeof value === "object" && value !== null && (value as { readonly __rpcError?: unknown }).__rpcError === true;
}

function makeRpcContext() {
  return {
    signal: new AbortController().signal,
    error: (name: string, message: string, data?: unknown) =>
      ({ __rpcError: true, name, message, data }) as never,
  };
}

const TEST_PROVIDER: ProviderMeta = {
  id: "openrouter/free",
  name: "OpenRouter Free",
  category: "free_router",
  status: "active",
  zeroEligible: true,
  billableRisk: false,
  aliases: [],
  caveats: [],
  notes: "Test remote provider",
};

const TEST_FAMILY: FamilyMeta = {
  id: "qwen-3-32b",
  displayName: "Qwen 3 32B",
  vendor: "Alibaba",
  aliases: ["qwen3-32b"],
  capabilities: ["code", "tool_use"],
  contextWindow: 131_072,
  releaseDate: "2026-02-01",
  openWeights: true,
};

async function createTestHarness(fetchFn?: FetchLike) {
  const storage = createMemoryStorage();
  const policyStore = new PolicyStore(storage, { offlineMode: false });
  await policyStore.hydrate();

  const registrySync = new RegistrySyncManager({
    storage,
    fetchFn,
    defaultUrl: "https://registry.example.test/combined.json",
  });
  await registrySync.hydrate();

  const cooldownStore = new CooldownStore(storage);
  const rawModels: readonly RawModelInput[] = [
    {
      providerID: "groq",
      id: "qwen-3-32b",
      name: "Qwen 3 32B Groq",
      family: "qwen-3-32b",
      contextLimit: 131_072,
      cost: [{ input: 0, output: 0 }],
      supportsTools: true,
    },
    {
      providerID: "cerebras",
      id: "qwen-3-32b",
      name: "Qwen 3 32B Cerebras",
      family: "qwen-3-32b",
      contextLimit: 131_072,
      cost: [{ input: 0, output: 0 }],
      supportsTools: true,
    },
    {
      providerID: "anthropic",
      id: "claude-paid",
      name: "Paid Flagship",
      family: "claude-paid",
      contextLimit: 200_000,
      cost: [{ input: 3.0, output: 15.0 }],
      supportsTools: true,
    },
  ];

  const catalogMap = new Map<string, CatalogEntry>();
  let reloadCount = 0;

  function rebuildCatalog(): void {
    catalogMap.clear();
    const policy = policyStore.getPolicy();
    const registry = registrySync.getRegistry();
    for (const raw of rawModels) {
      const entry = normalizeCatalogEntry(raw, policy, {
        providers: registry.providers,
        families: registry.families,
        cooldown: cooldownStore.get(`${raw.providerID}/${raw.id}`),
      });
      catalogMap.set(entry.key, entry);
    }
  }
  rebuildCatalog();

  const switchedSessions: Array<{ readonly sessionID: string; readonly id: string; readonly providerID: string }> = [];
  const stateEvents: Array<{ readonly reason: string; readonly state: ZeroState }> = [];
  const failoverEvents: FailoverEvent[] = [];

  const emitter: ZeroRpcEventEmitter = {
    stateChanged: async (reason, state) => {
      stateEvents.push({ reason, state });
    },
    failoverTriggered: async (event) => {
      failoverEvents.push(event);
    },
  };

  const failoverEngine = new FailoverEngine({
    storage,
    session: {
      switchModel: async (input) => {
        switchedSessions.push({
          sessionID: String(input.sessionID),
          id: String(input.model.id),
          providerID: String(input.model.providerID),
        });
      },
    },
    getPolicy: () => policyStore.getPolicy(),
    getCatalogEntries: () => Array.from(catalogMap.values()),
    cooldownStore,
  });

  function buildState(): ZeroState {
    const registry = registrySync.getRegistry();
    const defaultModel = policyStore.getDefaultModel();
    let visibleModels = 0;
    for (const entry of catalogMap.values()) {
      if (entry.visible) visibleModels += 1;
    }
    return {
      policy: policyStore.getPolicy(),
      ...(defaultModel !== undefined ? { defaultModel } : {}),
      registryVersion: registry.schemaVersion,
      registrySource: registry.source,
      registryUpdatedAt: registry.updatedAt,
      totalModels: catalogMap.size,
      visibleModels,
      activeCooldowns: cooldownStore.prune(),
      recentFailovers: [...failoverEngine.getRecentFailovers()],
    };
  }

  const handlers = createZeroRpcHandlers({
    policyStore,
    registrySync,
    failoverEngine,
    getCatalogEntries: () => Array.from(catalogMap.values()),
    getCatalogEntry: (key) => catalogMap.get(key),
    getCatalogSize: () => catalogMap.size,
    reloadModels: async () => {
      reloadCount += 1;
      rebuildCatalog();
    },
    switchSessionModel: async (input) => {
      switchedSessions.push({
        sessionID: String(input.sessionID),
        id: String(input.model.id),
        providerID: String(input.model.providerID),
      });
    },
    buildState,
    getEmitter: () => emitter,
  });

  return {
    handlers,
    stateEvents,
    failoverEvents,
    switchedSessions,
    getReloadCount: () => reloadCount,
  };
}

describe("ZeroRpc Contract & StandardSchemaV1 Validation", () => {
  test("defines all 8 methods, 2 events, non-rpc.* custom error names, and StandardSchemaV1 validators", async () => {
    expect(ZERO_RPC_ID).toBe("opencode-zero");
    expect(ZeroRpc.id).toBe("opencode-zero");
    expect(Object.keys(ZeroRpc.methods).sort()).toEqual([
      "clearCooldown",
      "failoverNext",
      "getState",
      "listCatalog",
      "listProviders",
      "setDefaultModel",
      "setPolicy",
      "syncRegistry",
    ]);
    expect(Object.keys(ZeroRpc.events).sort()).toEqual(["failoverTriggered", "stateChanged"]);

    for (const method of Object.values(ZeroRpc.methods)) {
      if ("errors" in method && method.errors !== undefined) {
        for (const errName of Object.keys(method.errors)) {
          expect(errName.startsWith("rpc.")).toBe(false);
        }
      }
    }

    // Valid inputs pass StandardSchemaV1
    const okPolicy = await validateStandard(ZeroRpc.methods.setPolicy.input, {
      priceCeiling: "0.25",
      groupBy: "provider",
      sortBy: "price_asc",
    });
    expect(okPolicy.issues).toBeUndefined();

    // Invalid inputs fail StandardSchemaV1
    const badPolicy = await validateStandard(ZeroRpc.methods.setPolicy.input, {
      priceCeiling: "99.99",
    });
    expect(badPolicy.issues?.length).toBeGreaterThan(0);

    const badDefault = await validateStandard(ZeroRpc.methods.setDefaultModel.input, {
      providerID: "groq",
    });
    expect(badDefault.issues?.length).toBeGreaterThan(0);

    const badListCatalog = await validateStandard(ZeroRpc.methods.listCatalog.input, {
      facetTags: ["not_a_real_facet"],
    });
    expect(badListCatalog.issues?.length).toBeGreaterThan(0);

    // Event schemas validate object payloads
    const okStateEvent = await validateStandard(ZeroRpc.events.stateChanged.schema, {
      reason: "policy_updated",
      state: {
        policy: DEFAULT_ZERO_POLICY,
        registryVersion: "1.0.0",
        registrySource: "embedded",
        registryUpdatedAt: "2026-01-01T00:00:00Z",
        totalModels: 2,
        visibleModels: 2,
        activeCooldowns: [],
        recentFailovers: [],
      },
    });
    expect(okStateEvent.issues).toBeUndefined();

    const okFailoverEvent = await validateStandard(ZeroRpc.events.failoverTriggered.schema, {
      event: {
        id: "fo_1",
        timestamp: 1000,
        fromProviderID: "groq",
        fromModelID: "qwen-3-32b",
        toProviderID: "cerebras",
        toModelID: "qwen-3-32b",
        reason: "http_429",
        familyID: "qwen-3-32b",
        action: "switch_model",
      },
    });
    expect(okFailoverEvent.issues).toBeUndefined();
  });
});

describe("ZeroRpc End-to-End Handlers (All 8 Methods & Both Events)", () => {
  test("executes getState, setPolicy, setDefaultModel, listCatalog, listProviders, failoverNext, clearCooldown", async () => {
    const harness = await createTestHarness();
    const ctx = makeRpcContext();

    // 1. getState
    const initialState = (await harness.handlers.getState({}, ctx)) as ZeroState;
    expect(initialState.totalModels).toBe(3);
    expect(initialState.visibleModels).toBe(2);
    expect(initialState.registrySource).toBe("embedded");
    expect((await validateStandard(ZeroRpc.methods.getState.output, initialState)).issues).toBeUndefined();

    // 2. setPolicy
    const updatedState = (await harness.handlers.setPolicy(
      { hideBillable: true, sortBy: "name_asc" },
      ctx,
    )) as ZeroState;
    expect(updatedState.policy.sortBy).toBe("name_asc");
    expect(harness.getReloadCount()).toBe(1);
    expect(harness.stateEvents[0]?.reason).toBe("policy_updated");

    // 3. setDefaultModel (success + session switch + not_found + blocked_by_policy)
    const setDefaultOk = await harness.handlers.setDefaultModel(
      { providerID: "groq", modelID: "qwen-3-32b", sessionID: "sess-rpc" },
      ctx,
    );
    expect(isRpcError(setDefaultOk)).toBe(false);
    expect(setDefaultOk).toEqual({
      providerID: "groq",
      modelID: "qwen-3-32b",
      appliedToSession: true,
    });
    expect(harness.switchedSessions).toEqual([
      { sessionID: "sess-rpc", providerID: "groq", id: "qwen-3-32b" },
    ]);

    const notFoundErr = await harness.handlers.setDefaultModel(
      { providerID: "missing", modelID: "nope" },
      ctx,
    );
    expect(isRpcError(notFoundErr)).toBe(true);
    if (isRpcError(notFoundErr)) expect(notFoundErr.name).toBe("model_not_found");

    const blockedErr = await harness.handlers.setDefaultModel(
      { providerID: "anthropic", modelID: "claude-paid" },
      ctx,
    );
    expect(isRpcError(blockedErr)).toBe(true);
    if (isRpcError(blockedErr)) expect(blockedErr.name).toBe("model_blocked_by_policy");

    // 4. listCatalog
    const catalog = await harness.handlers.listCatalog(
      { groupBy: "flat", facetTags: ["tools", "zero_only"] },
      ctx,
    );
    expect((await validateStandard(ZeroRpc.methods.listCatalog.output, catalog)).issues).toBeUndefined();
    expect(catalog.totalModels).toBe(3);
    expect(catalog.visibleModels).toBe(2);
    expect(catalog.groups[0]?.poolSize).toBe(2);

    // 5. listProviders
    const providers = await harness.handlers.listProviders({ zeroEligibleOnly: true }, ctx);
    expect((await validateStandard(ZeroRpc.methods.listProviders.output, providers)).issues).toBeUndefined();
    expect(providers.providers.length).toBeGreaterThan(0);
    expect(providers.providers.every((p) => p.zeroEligible)).toBe(true);

    // Verify live configured/model counts and zero false positives on billable sub-routes
    const liveStorage = createMemoryStorage();
    const livePolicyStore = new PolicyStore(liveStorage);
    await livePolicyStore.hydrate();
    const liveRegistrySync = new RegistrySyncManager({ storage: liveStorage });
    await liveRegistrySync.hydrate();
    const liveRegistry = liveRegistrySync.getRegistry();
    const liveEntries: CatalogEntry[] = [
      normalizeCatalogEntry(
        {
          providerID: "openrouter",
          id: "google/gemma-4-31b-it:free",
          cost: [{ input: 0, output: 0 }],
          supportsTools: true,
        },
        livePolicyStore.getPolicy(),
        { providers: liveRegistry.providers, families: liveRegistry.families },
      ),
      normalizeCatalogEntry(
        {
          providerID: "openrouter",
          id: "anthropic/claude-sonnet-4",
          cost: [{ input: 3, output: 15 }],
          supportsTools: true,
        },
        livePolicyStore.getPolicy(),
        { providers: liveRegistry.providers, families: liveRegistry.families },
      ),
      normalizeCatalogEntry(
        {
          providerID: "openrouter",
          id: "anthropic/claude-opus-4",
          cost: [],
          supportsTools: true,
        },
        livePolicyStore.getPolicy(),
        { providers: liveRegistry.providers, families: liveRegistry.families },
      ),
      normalizeCatalogEntry(
        {
          providerID: "openrouter",
          id: "auto",
          cost: [{ input: 0, output: 0 }],
          supportsTools: true,
        },
        livePolicyStore.getPolicy(),
        { providers: liveRegistry.providers, families: liveRegistry.families },
      ),
      normalizeCatalogEntry(
        {
          providerID: "groq",
          id: "llama-3.3-70b-versatile",
          cost: [{ input: 0, output: 0 }],
          supportsTools: true,
        },
        livePolicyStore.getPolicy(),
        { providers: liveRegistry.providers, families: liveRegistry.families },
      ),
    ];
    // Paid, unpriced, and billable-router OpenRouter models must stay hidden and unmisbadged under Strict $0
    expect(liveEntries[0]?.visible).toBe(true);
    expect(liveEntries[1]?.visible).toBe(false);
    expect(liveEntries[1]?.tier).toBe("paid");
    expect(liveEntries[1]?.providerCategory).not.toBe("free_router");
    expect(liveEntries[1]?.badges).not.toContain("free_router");
    expect(liveEntries[2]?.visible).toBe(false);
    expect(liveEntries[2]?.tier).toBe("paid");
    expect(liveEntries[2]?.badges).not.toContain("free_router");
    expect(liveEntries[3]?.visible).toBe(false);
    expect(liveEntries[3]?.providerCategory).toBe("billable_router");

    const liveHandlers = createZeroRpcHandlers({
      policyStore: livePolicyStore,
      registrySync: liveRegistrySync,
      failoverEngine: new FailoverEngine({
        storage: liveStorage,
        session: { switchModel: async () => undefined },
        getPolicy: () => livePolicyStore.getPolicy(),
        getCatalogEntries: () => liveEntries,
        cooldownStore: new CooldownStore(liveStorage),
      }),
      getCatalogEntries: () => liveEntries,
      getCatalogEntry: (key) => liveEntries.find((e) => e.key === key),
      getCatalogSize: () => liveEntries.length,
      getActiveProviderIDs: async () => new Set(["openrouter", "opencode", "github-copilot"]),
      reloadModels: async () => undefined,
      switchSessionModel: async () => undefined,
      buildState: () => initialState,
      getEmitter: () => undefined,
    });
    const allLiveProviders = await liveHandlers.listProviders({}, ctx);
    expect(allLiveProviders.providers.length).toBe(35);
    expect(
      (await validateStandard(ZeroRpc.methods.listProviders.output, allLiveProviders)).issues,
    ).toBeUndefined();
    const byId = new Map(allLiveProviders.providers.map((p) => [p.id, p]));
    // openrouter/auto must NOT pollute openrouter/free's counts (3 non-billable-router OpenRouter entries: 1 visible)
    expect(byId.get("openrouter/free")).toMatchObject({
      configured: true,
      visibleModelCount: 1,
      totalModelCount: 3,
    });
    expect(byId.get("openrouter/auto")).toMatchObject({
      visibleModelCount: 0,
      totalModelCount: 1,
    });
    expect(byId.get("github-copilot-free")).toMatchObject({ configured: true });
    expect(byId.get("github-copilot/auto")).toMatchObject({
      configured: false,
      visibleModelCount: 0,
      totalModelCount: 0,
    });
    expect(byId.get("opencode-console")).toMatchObject({ configured: true });
    expect(byId.get("groq")).toMatchObject({
      configured: true,
      visibleModelCount: 1,
      totalModelCount: 1,
    });
    expect(byId.get("cerebras")).toMatchObject({
      configured: false,
      visibleModelCount: 0,
      totalModelCount: 0,
    });

    // 6. failoverNext (succeeds once, then no_failover_candidate when all $0 cooled)
    const fo1 = await harness.handlers.failoverNext(
      { sessionID: "sess-rpc", fromProviderID: "groq", fromModelID: "qwen-3-32b", statusCode: 429 },
      ctx,
    );
    expect(isRpcError(fo1)).toBe(false);
    expect((await validateStandard(ZeroRpc.methods.failoverNext.output, fo1)).issues).toBeUndefined();
    expect(harness.failoverEvents.length).toBe(1);
    expect(harness.stateEvents.some((e) => e.reason === "failover_triggered")).toBe(true);

    const fo2 = await harness.handlers.failoverNext(
      { sessionID: "sess-rpc", fromProviderID: "cerebras", fromModelID: "qwen-3-32b", statusCode: 429 },
      ctx,
    );
    expect(isRpcError(fo2)).toBe(true);
    if (isRpcError(fo2)) expect(fo2.name).toBe("no_failover_candidate");

    // 7. clearCooldown (invalid_target error + valid clear)
    const badClear = await harness.handlers.clearCooldown({}, ctx);
    expect(isRpcError(badClear)).toBe(true);
    if (isRpcError(badClear)) expect(badClear.name).toBe("invalid_target");

    const cleared = await harness.handlers.clearCooldown({ all: true }, ctx);
    expect(isRpcError(cleared)).toBe(false);
    expect((await validateStandard(ZeroRpc.methods.clearCooldown.output, cleared)).issues).toBeUndefined();
    expect(harness.stateEvents.some((e) => e.reason === "cooldown_cleared")).toBe(true);
  });

  test("8. syncRegistry handles remote 200 OK, offlineMode, and registry_sync_failed error", async () => {
    const ctx = makeRpcContext();

    // Success remote sync
    const okFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          schemaVersion: "1.4.0",
          updatedAt: "2026-07-01T00:00:00Z",
          providers: [TEST_PROVIDER],
          families: [TEST_FAMILY],
        }),
        { status: 200, headers: { etag: '"rpc-etag-1"' } },
      );

    const okHarness = await createTestHarness(okFetch);
    const synced = await okHarness.handlers.syncRegistry({ force: true }, ctx);
    expect(isRpcError(synced)).toBe(false);
    expect((await validateStandard(ZeroRpc.methods.syncRegistry.output, synced)).issues).toBeUndefined();
    expect("updated" in synced).toBe(true);
    if ("updated" in synced) {
      expect(synced.updated).toBe(true);
      expect(synced.source).toBe("remote");
      expect(synced.etag).toBe('"rpc-etag-1"');
    }
    expect(okHarness.stateEvents.some((e) => e.reason === "registry_synced_remote")).toBe(true);

    // Offline mode skips network
    await okHarness.handlers.setPolicy({ offlineMode: true }, ctx);
    const offlineRes = await okHarness.handlers.syncRegistry({}, ctx);
    expect(isRpcError(offlineRes)).toBe(false);
    expect("updated" in offlineRes).toBe(true);
    if ("updated" in offlineRes) expect(offlineRes.updated).toBe(false);

    // Error propagation
    const failFetch: FetchLike = async () => new Response("error", { status: 503 });
    const failHarness = await createTestHarness(failFetch);
    const failed = await failHarness.handlers.syncRegistry({}, ctx);
    expect(isRpcError(failed)).toBe(true);
    if (isRpcError(failed)) expect(failed.name).toBe("registry_sync_failed");
  });
});
