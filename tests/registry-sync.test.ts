import { describe, expect, test } from "bun:test";
import type { Schema } from "effect";
import { KEY_REGISTRY, toStorageJson, type ZeroStorageAdapter } from "../src/server/policy-store.ts";
import {
  REGISTRY_SYNC_TIMEOUT_MS,
  RegistrySyncManager,
  validateFamiliesDocument,
  validateProvidersDocument,
  type FetchLike,
} from "../src/server/registry-sync.ts";
import type { FamilyMeta, ProviderMeta, RegistryData } from "../src/shared/types.ts";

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

const VALID_PROVIDER: ProviderMeta = {
  id: "openrouter/free",
  name: "OpenRouter Free Router",
  category: "free_router",
  status: "active",
  zeroEligible: true,
  billableRisk: false,
  aliases: ["openrouter:free"],
  caveats: ["rate_limited"],
  notes: "Valid test provider entry",
};

const VALID_FAMILY: FamilyMeta = {
  id: "qwen-3-coder",
  displayName: "Qwen 3 Coder",
  vendor: "Alibaba",
  aliases: ["qwen3-coder"],
  capabilities: ["code", "tool_use"],
  contextWindow: 262_144,
  releaseDate: "2026-01-20",
  openWeights: true,
};

function makeCombinedPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: "1.2.0",
    updatedAt: "2026-06-01T00:00:00Z",
    providers: [VALID_PROVIDER],
    families: [VALID_FAMILY],
    ...overrides,
  };
}

function makeCachedRegistry(overrides: Partial<RegistryData> = {}): RegistryData {
  return {
    schemaVersion: "1.1.0",
    updatedAt: "2026-05-01T00:00:00Z",
    etag: '"cached-etag-1"',
    source: "cache",
    providers: [VALID_PROVIDER],
    families: [VALID_FAMILY],
    ...overrides,
  };
}

describe("Pillar 4: Community Registry Auto-Sync (ETag, 304, Timeout, Validation & Fallbacks)", () => {
  test("exports 10s REGISTRY_SYNC_TIMEOUT_MS and handles 200 OK with ETag stored in ctx.storage", async () => {
    expect(REGISTRY_SYNC_TIMEOUT_MS).toBe(10_000);
    const storage = createMemoryStorage();
    const seenHeaders: Array<Record<string, string>> = [];

    const fetchFn: FetchLike = async (_input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenHeaders.push({ ...headers });
      expect(init?.signal).toBeDefined();
      return new Response(JSON.stringify(makeCombinedPayload()), {
        status: 200,
        headers: { "content-type": "application/json", etag: '"v1.2.0-etag"' },
      });
    };

    const manager = new RegistrySyncManager({
      storage,
      fetchFn,
      defaultUrl: "https://registry.example.test/combined.json",
    });
    await manager.hydrate();

    const res = await manager.sync();
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.updated).toBe(true);
      expect(res.registry.source).toBe("remote");
      expect(res.registry.etag).toBe('"v1.2.0-etag"');
      expect(res.registry.schemaVersion).toBe("1.2.0");
      expect(res.registry.providers.length).toBe(1);
      expect(res.registry.families.length).toBe(1);
    }
    expect(storage.data.has(KEY_REGISTRY)).toBe(true);
    expect(seenHeaders.length).toBe(1);
  });

  test("sends If-None-Match on subsequent sync, handles 304 Not Modified, and bypasses ETag when force: true", async () => {
    const storage = createMemoryStorage({
      [KEY_REGISTRY]: toStorageJson(makeCachedRegistry({ etag: '"etag-abc"' })),
    });
    const sentIfNoneMatch: Array<string | undefined> = [];

    const fetchFn: FetchLike = async (_input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      sentIfNoneMatch.push(headers["if-none-match"]);
      if (headers["if-none-match"] === '"etag-abc"') {
        return new Response(null, { status: 304 });
      }
      return new Response(JSON.stringify(makeCombinedPayload({ schemaVersion: "1.3.0" })), {
        status: 200,
        headers: { etag: '"etag-def"' },
      });
    };

    const manager = new RegistrySyncManager({
      storage,
      fetchFn,
      defaultUrl: "https://registry.example.test/combined.json",
    });
    await manager.hydrate();
    expect(manager.getRegistry().source).toBe("cache");

    const notModified = await manager.sync();
    expect(notModified.ok).toBe(true);
    if (notModified.ok) {
      expect(notModified.updated).toBe(false);
      expect(notModified.registry.etag).toBe('"etag-abc"');
    }

    const forced = await manager.sync({ force: true });
    expect(forced.ok).toBe(true);
    if (forced.ok) {
      expect(forced.updated).toBe(true);
      expect(forced.registry.etag).toBe('"etag-def"');
      expect(forced.registry.schemaVersion).toBe("1.3.0");
    }

    expect(sentIfNoneMatch).toEqual(['"etag-abc"', undefined]);
  });

  test("supports split providersUrl + familiesUrl sync with composite ETag and 304 handling", async () => {
    const storage = createMemoryStorage();
    let callCount = 0;

    const fetchFn: FetchLike = async (input, init) => {
      callCount += 1;
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers["if-none-match"] !== undefined) {
        return new Response(null, { status: 304 });
      }
      if (url.endsWith("providers.json")) {
        return new Response(
          JSON.stringify({
            schemaVersion: "1.2.0",
            registryType: "providers",
            updatedAt: "2026-06-01T00:00:00Z",
            providers: [VALID_PROVIDER],
          }),
          { status: 200, headers: { etag: '"p-1"' } },
        );
      }
      return new Response(
        JSON.stringify({
          schemaVersion: "1.2.0",
          registryType: "families",
          updatedAt: "2026-06-02T00:00:00Z",
          families: [VALID_FAMILY],
        }),
        { status: 200, headers: { etag: '"f-1"' } },
      );
    };

    const manager = new RegistrySyncManager({
      storage,
      fetchFn,
      defaultProvidersUrl: "https://registry.example.test/providers.json",
      defaultFamiliesUrl: "https://registry.example.test/families.json",
    });

    const first = await manager.sync();
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.updated).toBe(true);
      expect(first.registry.etag).toBe('"p-1"|"f-1"');
    }

    const second = await manager.sync();
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.updated).toBe(false);
    }
    expect(callCount).toBe(4);
  });

  test("handles timeout/abort cleanly and falls back to ctx.storage cache or bundled registry", async () => {
    const storageWithCache = createMemoryStorage({
      [KEY_REGISTRY]: toStorageJson(makeCachedRegistry()),
    });

    const abortingFetch: FetchLike = async (_input, init) => {
      expect(init?.signal).toBeDefined();
      throw new DOMException("The operation timed out", "TimeoutError");
    };

    const cachedManager = new RegistrySyncManager({
      storage: storageWithCache,
      fetchFn: abortingFetch,
      defaultUrl: "https://registry.example.test/combined.json",
    });
    const resCached = await cachedManager.sync();
    expect(resCached.ok).toBe(false);
    if (!resCached.ok) {
      expect(resCached.code).toBe("timeout");
      expect(resCached.registry.source).toBe("cache");
      expect(resCached.registry.providers.length).toBe(1);
    }

    // Without cache, falls back to bundled registry (35 providers, 53 families)
    const emptyStorage = createMemoryStorage();
    const bundledManager = new RegistrySyncManager({
      storage: emptyStorage,
      fetchFn: abortingFetch,
      defaultUrl: "https://registry.example.test/combined.json",
    });
    const resBundled = await bundledManager.sync();
    expect(resBundled.ok).toBe(false);
    if (!resBundled.ok) {
      expect(resBundled.code).toBe("timeout");
      expect(resBundled.registry.source).toBe("embedded");
      expect(resBundled.registry.providers.length).toBe(35);
      expect(resBundled.registry.families.length).toBe(53);
    }
  });

  test("rejects invalid JSON and schema violations -> falls back to cache -> falls back to bundled registry", async () => {
    // 1) Invalid schema with cache present -> falls back to cache
    const cachedStorage = createMemoryStorage({
      [KEY_REGISTRY]: toStorageJson(makeCachedRegistry()),
    });
    const invalidSchemaFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          schemaVersion: "not-semver",
          updatedAt: "2026-06-01T00:00:00Z",
          providers: [{ id: "x", category: "invalid_cat" }],
          families: [],
          extraUnknownKey: true,
        }),
        { status: 200 },
      );

    const managerWithCache = new RegistrySyncManager({
      storage: cachedStorage,
      fetchFn: invalidSchemaFetch,
      defaultUrl: "https://registry.example.test/combined.json",
    });
    const resInvalidCached = await managerWithCache.sync();
    expect(resInvalidCached.ok).toBe(false);
    if (!resInvalidCached.ok) {
      expect(resInvalidCached.code).toBe("invalid_schema");
      expect(resInvalidCached.registry.source).toBe("cache");
    }

    // 2) Malformed JSON with empty storage -> falls back to bundled registry
    const malformedFetch: FetchLike = async () => new Response("{not valid json", { status: 200 });
    const managerNoCache = new RegistrySyncManager({
      storage: createMemoryStorage(),
      fetchFn: malformedFetch,
      defaultUrl: "https://registry.example.test/combined.json",
    });
    const resMalformed = await managerNoCache.sync();
    expect(resMalformed.ok).toBe(false);
    if (!resMalformed.ok) {
      expect(resMalformed.code).toBe("invalid_schema");
      expect(resMalformed.registry.source).toBe("embedded");
      expect(resMalformed.registry.providers.length).toBe(35);
      expect(resMalformed.registry.families.length).toBe(53);
    }

    // Direct validator checks
    expect(validateProvidersDocument({ registryType: "wrong" }).ok).toBe(false);
    expect(validateFamiliesDocument({ registryType: "wrong" }).ok).toBe(false);
    expect(
      validateProvidersDocument({
        schemaVersion: "1.0.0",
        registryType: "providers",
        updatedAt: "2026-06-01T00:00:00Z",
        providers: [{ ...VALID_PROVIDER, docsUrl: "ftp://example.com/docs" }],
      }).ok,
    ).toBe(false);
    expect(
      validateProvidersDocument({
        schemaVersion: "1.0.0",
        registryType: "providers",
        updatedAt: "not-a-valid-date",
        providers: [VALID_PROVIDER],
      }).ok,
    ).toBe(false);
      expect(
        validateProvidersDocument({
          schemaVersion: "1.0.0",
          registryType: "providers",
          updatedAt: "2026-06-01T00:00:00Z",
          providers: [
            {
              ...VALID_PROVIDER,
              docsUrl: "http://example.com/docs",
              opencodeProviderId: "inferx",
              authMethod: "builtin_connect",
              envVars: ["INFERX_API_KEY"],
              noCardRequired: true,
              signupUrl: "https://inferx.net",
            },
          ],
        }).ok,
      ).toBe(true);
      expect(
        validateProvidersDocument({
          schemaVersion: "1.0.0",
          registryType: "providers",
          updatedAt: "2026-06-01T00:00:00Z",
          providers: [{ ...VALID_PROVIDER, authMethod: "invalid_auth" }],
        }).ok,
      ).toBe(false);
      expect(
        validateProvidersDocument({
          schemaVersion: "1.0.0",
          registryType: "providers",
          updatedAt: "2026-06-01T00:00:00Z",
          providers: [{ ...VALID_PROVIDER, envVars: ["not-uppercase"] }],
        }).ok,
      ).toBe(false);
  });

  test("offlineMode skips all network calls and returns fallback registry", async () => {
    let fetchInvocations = 0;
    const countingFetch: FetchLike = async () => {
      fetchInvocations += 1;
      return new Response("{}", { status: 200 });
    };

    const manager = new RegistrySyncManager({
      storage: createMemoryStorage(),
      fetchFn: countingFetch,
      defaultUrl: "https://registry.example.test/combined.json",
    });

    const result = await manager.sync({ offlineMode: true });
    expect(fetchInvocations).toBe(0);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.updated).toBe(false);
      expect(result.skippedOffline).toBe(true);
      expect(result.registry.source).toBe("embedded");
      expect(result.registry.providers.length).toBe(35);
    }
  });
});
