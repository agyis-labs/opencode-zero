import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  CapabilityTag,
  CaveatTag,
  FamilyMeta,
  ProviderAuthMethod,
  ProviderCategory,
  ProviderMeta,
  ProviderStatus,
  RegistryData,
} from "../shared/types.ts";
import {
  isRecord,
  KEY_REGISTRY,
  toStorageJson,
  type ZeroStorageAdapter,
} from "./policy-store.ts";

export const REGISTRY_SYNC_TIMEOUT_MS = 10_000;
export const DEFAULT_REGISTRY_BASE_URL =
  "https://raw.githubusercontent.com/agyis-labs/opencode-zero/main/registry";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface RegistryValidationResult<T> {
  readonly ok: boolean;
  readonly value?: T | undefined;
  readonly errors: readonly string[];
}

export interface RegistrySyncOptions {
  readonly force?: boolean | undefined;
  readonly url?: string | undefined;
  readonly providersUrl?: string | undefined;
  readonly familiesUrl?: string | undefined;
  readonly offlineMode?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
}

export type RegistrySyncResult =
  | {
      readonly ok: true; // agyis: no-mutant Type-level discriminated union tag
      readonly updated: boolean;
      readonly skippedOffline?: boolean | undefined;
      readonly registry: RegistryData;
    }
  | {
      readonly ok: false; // agyis: no-mutant Type-level discriminated union tag
      readonly code: "http_error" | "invalid_schema" | "timeout" | "network_error";
      readonly detail: string;
      readonly registry: RegistryData;
    };

export interface RegistrySyncManagerConfig {
  readonly storage: ZeroStorageAdapter;
  readonly fetchFn?: FetchLike | undefined;
  readonly timeoutMs?: number | undefined;
  readonly defaultUrl?: string | undefined;
  readonly defaultProvidersUrl?: string | undefined;
  readonly defaultFamiliesUrl?: string | undefined;
  readonly loadBundled?: (() => Promise<RegistryData>) | undefined;
}

const SEMVER_RE = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9._/-]*$/;
const OPENCODE_PROVIDER_ID_RE = /^[a-z0-9][a-z0-9._-]*$/;
const ENV_VAR_RE = /^[A-Z0-9_]+$/;
const FAMILY_ID_RE = /^[a-z0-9][a-z0-9._-]*$/;
const RELEASE_DATE_RE = /^[0-9]{4}-[0-9]{2}(-[0-9]{2})?$/;

const PROVIDER_CATEGORIES = new Set<ProviderCategory>([
  "free_router",
  "billable_router",
  "free_sandbox",
  "plan_included",
  "unbilled",
  "broken_trap",
  "discontinued_trap",
]);
const PROVIDER_STATUSES = new Set<ProviderStatus>([
  "active",
  "caveated",
  "billable",
  "broken",
  "discontinued",
]);
const PROVIDER_AUTH_METHODS = new Set<ProviderAuthMethod>([
  "builtin_connect",
  "oauth",
  "local",
  "custom_config",
]);
const CAVEAT_TAGS = new Set<CaveatTag>([
  "privacy_logging",
  "non_commercial",
  "phone_verification",
  "regional_restriction",
  "web_only",
  "cli_only_403",
  "rate_limited",
  "billable_routing",
  "plan_quota",
  "discontinued_free_tier",
  "oauth_revoked",
  "terms_restriction",
]);
const CAPABILITY_TAGS = new Set<CapabilityTag>([
  "chat",
  "code",
  "reasoning",
  "vision",
  "tool_use",
  "long_context",
  "multilingual",
  "fast",
  "moe",
  "open_weights",
]);

const PROVIDER_KEYS = new Set([
  "id",
  "name",
  "category",
  "status",
  "zeroEligible",
  "billableRisk",
  "aliases",
  "quotaSummary",
  "caveats",
  "docsUrl",
  "notes",
  "opencodeProviderId",
  "authMethod",
  "envVars",
  "noCardRequired",
  "signupUrl",
]);
const FAMILY_KEYS = new Set([
  "id",
  "displayName",
  "vendor",
  "aliases",
  "capabilities",
  "contextWindow",
  "releaseDate",
  "openWeights",
]);
const PROVIDERS_DOC_KEYS = new Set(["schemaVersion", "registryType", "updatedAt", "providers"]);
const FAMILIES_DOC_KEYS = new Set(["schemaVersion", "registryType", "updatedAt", "families"]);
const COMBINED_DOC_KEYS = new Set([
  "schemaVersion",
  "updatedAt",
  "providers",
  "families",
  "etag",
  "source",
]);

function isValidUri(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch (error) {
    return error === undefined;
  }
}

function isValidDateTime(value: string): boolean {
  return value.length >= 10 && !Number.isNaN(Date.parse(value));
}

function hasUniqueStrings(items: readonly string[]): boolean {
  return new Set(items).size === items.length;
}

function checkAllowedKeys(
  raw: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  path: string,
  errors: string[],
): void {
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) errors.push(`${path}: unexpected property "${key}"`);
  }
}

export function validateProviderRecord(
  raw: unknown,
  path: string,
): RegistryValidationResult<ProviderMeta> {
  if (!isRecord(raw)) return { ok: false, errors: [`${path}: expected object`] };
  const errors: string[] = [];
  checkAllowedKeys(raw, PROVIDER_KEYS, path, errors);

  const {
    id, name, category, status, zeroEligible, billableRisk, aliases, caveats, notes,
    quotaSummary, docsUrl, opencodeProviderId, authMethod, envVars, noCardRequired, signupUrl,
  } = raw;
  if (typeof id !== "string" || id.length < 2 || !PROVIDER_ID_RE.test(id)) {
    errors.push(`${path}.id: invalid provider id`);
  }
  if (typeof name !== "string" || name.length < 2) errors.push(`${path}.name: minLength 2 required`);
  if (typeof category !== "string" || !PROVIDER_CATEGORIES.has(category as ProviderCategory)) {
    errors.push(`${path}.category: invalid category`);
  }
  if (typeof status !== "string" || !PROVIDER_STATUSES.has(status as ProviderStatus)) {
    errors.push(`${path}.status: invalid status`);
  }
  if (typeof zeroEligible !== "boolean") errors.push(`${path}.zeroEligible: expected boolean`);
  if (typeof billableRisk !== "boolean") errors.push(`${path}.billableRisk: expected boolean`);
  if (
    !Array.isArray(aliases) ||
    !aliases.every((item): item is string => typeof item === "string" && item.length >= 1) ||
    !hasUniqueStrings(aliases)
  ) {
    errors.push(`${path}.aliases: expected unique non-empty strings`);
  }
  if (
    !Array.isArray(caveats) ||
    !caveats.every((item): item is CaveatTag => typeof item === "string" && CAVEAT_TAGS.has(item as CaveatTag)) ||
    !hasUniqueStrings(caveats)
  ) {
    errors.push(`${path}.caveats: expected unique valid CaveatTag values`);
  }
  if (typeof notes !== "string" || notes.length < 4) errors.push(`${path}.notes: minLength 4 required`);
  if (quotaSummary !== undefined && (typeof quotaSummary !== "string" || quotaSummary.length < 1)) {
    errors.push(`${path}.quotaSummary: expected non-empty string`);
  }
  if (docsUrl !== undefined && (typeof docsUrl !== "string" || !isValidUri(docsUrl))) {
    errors.push(`${path}.docsUrl: expected valid URI`);
  }
  if (opencodeProviderId !== undefined && (typeof opencodeProviderId !== "string" || !OPENCODE_PROVIDER_ID_RE.test(opencodeProviderId))) {
    errors.push(`${path}.opencodeProviderId: invalid opencodeProviderId`);
  }
  if (authMethod !== undefined && (typeof authMethod !== "string" || !PROVIDER_AUTH_METHODS.has(authMethod as ProviderAuthMethod))) {
    errors.push(`${path}.authMethod: invalid authMethod`);
  }
  if (
    envVars !== undefined &&
    (!Array.isArray(envVars) ||
      !envVars.every((item): item is string => typeof item === "string" && ENV_VAR_RE.test(item)) ||
      !hasUniqueStrings(envVars))
  ) {
    errors.push(`${path}.envVars: expected unique uppercase env var names`);
  }
  if (noCardRequired !== undefined && typeof noCardRequired !== "boolean") {
    errors.push(`${path}.noCardRequired: expected boolean`);
  }
  if (signupUrl !== undefined && (typeof signupUrl !== "string" || !isValidUri(signupUrl))) {
    errors.push(`${path}.signupUrl: expected valid URI`);
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    errors: [],
    value: {
      id: id as string,
      name: name as string,
      category: category as ProviderCategory,
      status: status as ProviderStatus,
      zeroEligible: zeroEligible as boolean,
      billableRisk: billableRisk as boolean,
      aliases: [...(aliases as readonly string[])],
      ...(typeof quotaSummary === "string" ? { quotaSummary } : {}),
      caveats: [...(caveats as readonly CaveatTag[])],
      ...(typeof docsUrl === "string" ? { docsUrl } : {}),
      notes: notes as string,
      ...(typeof opencodeProviderId === "string" ? { opencodeProviderId } : {}),
      ...(typeof authMethod === "string" ? { authMethod: authMethod as ProviderAuthMethod } : {}),
      ...(Array.isArray(envVars) ? { envVars: [...(envVars as readonly string[])] } : {}),
      ...(typeof noCardRequired === "boolean" ? { noCardRequired } : {}),
      ...(typeof signupUrl === "string" ? { signupUrl } : {}),
    },
  };
}

export function validateFamilyRecord(
  raw: unknown,
  path: string,
): RegistryValidationResult<FamilyMeta> {
  if (!isRecord(raw)) return { ok: false, errors: [`${path}: expected object`] };
  const errors: string[] = [];
  checkAllowedKeys(raw, FAMILY_KEYS, path, errors);

  const { id, displayName, vendor, aliases, capabilities, contextWindow, openWeights, releaseDate } = raw;
  if (typeof id !== "string" || id.length < 2 || !FAMILY_ID_RE.test(id)) {
    errors.push(`${path}.id: invalid family id`);
  }
  if (typeof displayName !== "string" || displayName.length < 2) {
    errors.push(`${path}.displayName: minLength 2 required`);
  }
  if (typeof vendor !== "string" || vendor.length < 2) {
    errors.push(`${path}.vendor: minLength 2 required`);
  }
  if (
    !Array.isArray(aliases) ||
    !aliases.every((item): item is string => typeof item === "string" && item.length >= 1) ||
    !hasUniqueStrings(aliases)
  ) {
    errors.push(`${path}.aliases: expected unique non-empty strings`);
  }
  if (
    !Array.isArray(capabilities) ||
    capabilities.length < 1 ||
    !capabilities.every(
      (item): item is CapabilityTag => typeof item === "string" && CAPABILITY_TAGS.has(item as CapabilityTag),
    ) ||
    !hasUniqueStrings(capabilities)
  ) {
    errors.push(`${path}.capabilities: expected non-empty unique CapabilityTag array`);
  }
  if (typeof contextWindow !== "number" || !Number.isInteger(contextWindow) || contextWindow < 4096) {
    errors.push(`${path}.contextWindow: expected integer >= 4096`);
  }
  if (typeof openWeights !== "boolean") errors.push(`${path}.openWeights: expected boolean`);
  if (releaseDate !== undefined && (typeof releaseDate !== "string" || !RELEASE_DATE_RE.test(releaseDate))) {
    errors.push(`${path}.releaseDate: expected YYYY-MM or YYYY-MM-DD`);
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    errors: [],
    value: {
      id: id as string,
      displayName: displayName as string,
      vendor: vendor as string,
      aliases: [...(aliases as readonly string[])],
      capabilities: [...(capabilities as readonly CapabilityTag[])],
      contextWindow: contextWindow as number,
      ...(typeof releaseDate === "string" ? { releaseDate } : {}),
      openWeights: openWeights as boolean,
    },
  };
}

function validateArrayRecords<T>(
  raw: unknown,
  label: string,
  validator: (item: unknown, path: string) => RegistryValidationResult<T>,
  errors: string[],
): T[] {
  const results: T[] = [];
  if (!Array.isArray(raw) || raw.length < 1) {
    errors.push(`${label}: must be a non-empty array`);
    return results;
  }
  for (let i = 0; i < raw.length; i += 1) {
    const checked = validator(raw[i], `${label}[${i}]`);
    if (!checked.ok || checked.value === undefined) errors.push(...checked.errors);
    else results.push(checked.value);
  }
  return results;
}

export function validateProvidersDocument(raw: unknown): RegistryValidationResult<{
  readonly schemaVersion: string;
  readonly updatedAt: string;
  readonly providers: readonly ProviderMeta[];
}> {
  if (!isRecord(raw)) return { ok: false, errors: ["providers document: expected object"] };
  const errors: string[] = [];
  checkAllowedKeys(raw, PROVIDERS_DOC_KEYS, "providers document", errors);
  if (typeof raw["schemaVersion"] !== "string" || !SEMVER_RE.test(raw["schemaVersion"])) {
    errors.push("providers document: invalid schemaVersion");
  }
  if (raw["registryType"] !== "providers") {
    errors.push('providers document: registryType must be "providers"');
  }
  if (typeof raw["updatedAt"] !== "string" || !isValidDateTime(raw["updatedAt"])) {
    errors.push("providers document: invalid updatedAt");
  }
  const providers = validateArrayRecords(raw["providers"], "providers", validateProviderRecord, errors);
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    errors: [],
    value: {
      schemaVersion: raw["schemaVersion"] as string,
      updatedAt: raw["updatedAt"] as string,
      providers,
    },
  };
}

export function validateFamiliesDocument(raw: unknown): RegistryValidationResult<{
  readonly schemaVersion: string;
  readonly updatedAt: string;
  readonly families: readonly FamilyMeta[];
}> {
  if (!isRecord(raw)) return { ok: false, errors: ["families document: expected object"] };
  const errors: string[] = [];
  checkAllowedKeys(raw, FAMILIES_DOC_KEYS, "families document", errors);
  if (typeof raw["schemaVersion"] !== "string" || !SEMVER_RE.test(raw["schemaVersion"])) {
    errors.push("families document: invalid schemaVersion");
  }
  if (raw["registryType"] !== "families") {
    errors.push('families document: registryType must be "families"');
  }
  if (typeof raw["updatedAt"] !== "string" || !isValidDateTime(raw["updatedAt"])) {
    errors.push("families document: invalid updatedAt");
  }
  const families = validateArrayRecords(raw["families"], "families", validateFamilyRecord, errors);
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    errors: [],
    value: {
      schemaVersion: raw["schemaVersion"] as string,
      updatedAt: raw["updatedAt"] as string,
      families,
    },
  };
}

export function validateRegistryPayload(
  raw: unknown,
  fallback: RegistryData,
): RegistryValidationResult<{
  readonly schemaVersion: string;
  readonly updatedAt: string;
  readonly providers: readonly ProviderMeta[];
  readonly families: readonly FamilyMeta[];
}> {
  if (!isRecord(raw)) return { ok: false, errors: ["registry payload: expected object"] };

  if (raw["registryType"] === "providers") {
    const res = validateProvidersDocument(raw);
    if (!res.ok || res.value === undefined) return { ok: false, errors: res.errors };
    return {
      ok: true,
      errors: [],
      value: { ...res.value, families: fallback.families },
    };
  }
  if (raw["registryType"] === "families") {
    const res = validateFamiliesDocument(raw);
    if (!res.ok || res.value === undefined) return { ok: false, errors: res.errors };
    return {
      ok: true,
      errors: [],
      value: { ...res.value, providers: fallback.providers },
    };
  }

  const errors: string[] = [];
  checkAllowedKeys(raw, COMBINED_DOC_KEYS, "registry payload", errors);
  if (typeof raw["schemaVersion"] !== "string" || !SEMVER_RE.test(raw["schemaVersion"])) {
    errors.push("registry payload: invalid schemaVersion");
  }
  if (typeof raw["updatedAt"] !== "string" || !isValidDateTime(raw["updatedAt"])) {
    errors.push("registry payload: invalid updatedAt");
  }
  const providers = validateArrayRecords(raw["providers"], "providers", validateProviderRecord, errors);
  const families = validateArrayRecords(raw["families"], "families", validateFamilyRecord, errors);
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    errors: [],
    value: {
      schemaVersion: raw["schemaVersion"] as string,
      updatedAt: raw["updatedAt"] as string,
      providers,
      families,
    },
  };
}

const EMPTY_REGISTRY: RegistryData = {
  schemaVersion: "1.0.0",
  updatedAt: new Date(0).toISOString(),
  source: "embedded",
  providers: [],
  families: [],
};

export function parseCachedRegistry(raw: unknown): RegistryData | undefined {
  if (!isRecord(raw)) return undefined;
  const source = raw["source"];
  if (source !== "embedded" && source !== "remote" && source !== "cache") return undefined;
  const checked = validateRegistryPayload(raw, EMPTY_REGISTRY);
  if (!checked.ok || checked.value === undefined) return undefined;
  const etag = typeof raw["etag"] === "string" && raw["etag"].length > 0 ? raw["etag"] : undefined;
  return {
    schemaVersion: checked.value.schemaVersion,
    updatedAt: checked.value.updatedAt,
    ...(etag !== undefined ? { etag } : {}),
    source: "cache",
    providers: checked.value.providers,
    families: checked.value.families,
  };
}

export async function loadBundledRegistry(): Promise<RegistryData> {
  try {
    const serverDir = dirname(fileURLToPath(import.meta.url));
    const [providersText, familiesText] = await Promise.all([
      readFile(resolve(serverDir, "../../registry/providers.json"), "utf8"),
      readFile(resolve(serverDir, "../../registry/families.json"), "utf8"),
    ]);
    const pChecked = validateProvidersDocument(JSON.parse(providersText));
    const fChecked = validateFamiliesDocument(JSON.parse(familiesText));
    if (!pChecked.ok || !fChecked.ok || pChecked.value === undefined || fChecked.value === undefined) {
      return EMPTY_REGISTRY;
    }
    return {
      schemaVersion: pChecked.value.schemaVersion,
      updatedAt:
        pChecked.value.updatedAt >= fChecked.value.updatedAt
          ? pChecked.value.updatedAt
          : fChecked.value.updatedAt,
      source: "embedded",
      providers: pChecked.value.providers,
      families: fChecked.value.families,
    };
  } catch (error) {
    console.warn("[@agyis-labs/opencode-zero] Bundled registry load failed:", error);
    return EMPTY_REGISTRY;
  }
}

function buildCombinedSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return externalSignal === undefined ? timeoutSignal : AbortSignal.any([timeoutSignal, externalSignal]);
}

function isTimeoutOrAbortError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const msg = error.message.toLowerCase();
  return error.name === "TimeoutError" || error.name === "AbortError" || msg.includes("timed out") || msg.includes("aborted");
}

export class RegistrySyncManager {
  private readonly storage: ZeroStorageAdapter;
  private readonly fetchFn: FetchLike | undefined;
  private readonly timeoutMs: number;
  private readonly defaultUrl: string | undefined;
  private readonly defaultProvidersUrl: string;
  private readonly defaultFamiliesUrl: string;
  private readonly loadBundledFn: () => Promise<RegistryData>;
  private registry: RegistryData = EMPTY_REGISTRY;
  private bundledCache: RegistryData | undefined;

  constructor(config: RegistrySyncManagerConfig) {
    this.storage = config.storage;
    this.fetchFn = config.fetchFn;
    this.timeoutMs = config.timeoutMs ?? REGISTRY_SYNC_TIMEOUT_MS;
    this.defaultUrl = config.defaultUrl;
    this.defaultProvidersUrl = config.defaultProvidersUrl ?? `${DEFAULT_REGISTRY_BASE_URL}/providers.json`;
    this.defaultFamiliesUrl = config.defaultFamiliesUrl ?? `${DEFAULT_REGISTRY_BASE_URL}/families.json`;
    this.loadBundledFn = config.loadBundled ?? loadBundledRegistry;
  }

  getRegistry(): RegistryData {
    return this.registry;
  }

  private async getBundled(): Promise<RegistryData> {
    if (this.bundledCache === undefined) this.bundledCache = await this.loadBundledFn();
    return this.bundledCache;
  }

  async hydrate(): Promise<RegistryData> {
    const cached = parseCachedRegistry(await this.storage.get(KEY_REGISTRY));
    this.registry = cached ?? (await this.getBundled());
    return this.registry;
  }

  private async ensureFallbackRegistry(): Promise<RegistryData> {
    if (this.registry.providers.length > 0 && this.registry.families.length > 0) {
      return this.registry;
    }
    const cached = parseCachedRegistry(await this.storage.get(KEY_REGISTRY));
    this.registry = cached ?? (await this.getBundled());
    return this.registry;
  }

  private getFetch(): FetchLike {
    return this.fetchFn ?? globalThis.fetch;
  }

  async sync(options: RegistrySyncOptions = {}): Promise<RegistrySyncResult> {
    if (options.offlineMode === true) {
      return {
        ok: true,
        updated: false,
        skippedOffline: true,
        registry: await this.ensureFallbackRegistry(),
      };
    }

    const singleUrl = options.url?.trim() || this.defaultUrl?.trim();
    if (singleUrl !== undefined && singleUrl.length > 0) {
      return this.syncSingleUrl(singleUrl, options);
    }

    const providersUrl = options.providersUrl?.trim() || this.defaultProvidersUrl;
    const familiesUrl = options.familiesUrl?.trim() || this.defaultFamiliesUrl;
    return this.syncSplitUrls(providersUrl, familiesUrl, options);
  }

  private async syncSingleUrl(url: string, options: RegistrySyncOptions): Promise<RegistrySyncResult> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (options.force !== true && this.registry.etag !== undefined) {
      headers["if-none-match"] = this.registry.etag;
    }

    try {
      const response = await this.getFetch()(url, {
        headers,
        signal: buildCombinedSignal(this.timeoutMs, options.signal),
      });

      if (response.status === 304) {
        return { ok: true, updated: false, registry: this.registry };
      }
      if (!response.ok) {
        return {
          ok: false,
          code: "http_error",
          detail: `HTTP ${response.status}`,
          registry: await this.ensureFallbackRegistry(),
        };
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch (parseError) {
        const msg = parseError instanceof Error ? parseError.message : String(parseError);
        return {
          ok: false,
          code: "invalid_schema",
          detail: `Malformed JSON: ${msg}`,
          registry: await this.ensureFallbackRegistry(),
        };
      }

      const validated = validateRegistryPayload(payload, this.registry);
      if (!validated.ok || validated.value === undefined) {
        return {
          ok: false,
          code: "invalid_schema",
          detail: validated.errors.slice(0, 3).join("; "),
          registry: await this.ensureFallbackRegistry(),
        };
      }

      const etag = response.headers.get("etag") ?? this.registry.etag;
      this.registry = {
        schemaVersion: validated.value.schemaVersion,
        updatedAt: validated.value.updatedAt,
        ...(etag !== undefined ? { etag } : {}),
        source: "remote",
        providers: validated.value.providers,
        families: validated.value.families,
      };
      await this.storage.set(KEY_REGISTRY, toStorageJson(this.registry));
      return { ok: true, updated: true, registry: this.registry };
    } catch (error) {
      return {
        ok: false,
        code: isTimeoutOrAbortError(error) ? "timeout" : "network_error",
        detail: error instanceof Error ? error.message : String(error),
        registry: await this.ensureFallbackRegistry(),
      };
    }
  }

  private async syncSplitUrls(
    providersUrl: string,
    familiesUrl: string,
    options: RegistrySyncOptions,
  ): Promise<RegistrySyncResult> {
    const pHeaders: Record<string, string> = { accept: "application/json" };
    const fHeaders: Record<string, string> = { accept: "application/json" };
    if (options.force !== true && this.registry.etag !== undefined) {
      const parts = this.registry.etag.split("|");
      if (parts.length === 2 && parts[0] && parts[1]) {
        pHeaders["if-none-match"] = parts[0];
        fHeaders["if-none-match"] = parts[1];
      } else {
        pHeaders["if-none-match"] = this.registry.etag;
        fHeaders["if-none-match"] = this.registry.etag;
      }
    }

    try {
      const signal = buildCombinedSignal(this.timeoutMs, options.signal);
      const [pRes, fRes] = await Promise.all([
        this.getFetch()(providersUrl, { headers: pHeaders, signal }),
        this.getFetch()(familiesUrl, { headers: fHeaders, signal }),
      ]);

      if (pRes.status === 304 && fRes.status === 304) {
        return { ok: true, updated: false, registry: this.registry };
      }
      if ((pRes.status !== 304 && !pRes.ok) || (fRes.status !== 304 && !fRes.ok)) {
        return {
          ok: false,
          code: "http_error",
          detail: `HTTP ${!pRes.ok ? pRes.status : fRes.status}`,
          registry: await this.ensureFallbackRegistry(),
        };
      }

      let providers = this.registry.providers;
      let families = this.registry.families;
      let schemaVersion = this.registry.schemaVersion;
      let updatedAt = this.registry.updatedAt;

      if (pRes.status !== 304) {
        let pPayload: unknown;
        try {
          pPayload = await pRes.json();
        } catch (parseError) {
          const msg = parseError instanceof Error ? parseError.message : String(parseError);
          return {
            ok: false,
            code: "invalid_schema",
            detail: `Malformed providers JSON: ${msg}`,
            registry: await this.ensureFallbackRegistry(),
          };
        }
        const pChecked = validateProvidersDocument(pPayload);
        if (!pChecked.ok || pChecked.value === undefined) {
          return {
            ok: false,
            code: "invalid_schema",
            detail: pChecked.errors.slice(0, 3).join("; "),
            registry: await this.ensureFallbackRegistry(),
          };
        }
        providers = pChecked.value.providers;
        schemaVersion = pChecked.value.schemaVersion;
        updatedAt = pChecked.value.updatedAt;
      }

      if (fRes.status !== 304) {
        let fPayload: unknown;
        try {
          fPayload = await fRes.json();
        } catch (parseError) {
          const msg = parseError instanceof Error ? parseError.message : String(parseError);
          return {
            ok: false,
            code: "invalid_schema",
            detail: `Malformed families JSON: ${msg}`,
            registry: await this.ensureFallbackRegistry(),
          };
        }
        const fChecked = validateFamiliesDocument(fPayload);
        if (!fChecked.ok || fChecked.value === undefined) {
          return {
            ok: false,
            code: "invalid_schema",
            detail: fChecked.errors.slice(0, 3).join("; "),
            registry: await this.ensureFallbackRegistry(),
          };
        }
        families = fChecked.value.families;
        if (fChecked.value.updatedAt > updatedAt) updatedAt = fChecked.value.updatedAt;
      }

      const pEtag = pRes.headers.get("etag");
      const fEtag = fRes.headers.get("etag");
      const etag = pEtag !== null && fEtag !== null ? `${pEtag}|${fEtag}` : (pEtag ?? fEtag ?? this.registry.etag);

      this.registry = {
        schemaVersion,
        updatedAt,
        ...(etag !== undefined ? { etag } : {}),
        source: "remote",
        providers,
        families,
      };
      await this.storage.set(KEY_REGISTRY, toStorageJson(this.registry));
      return { ok: true, updated: true, registry: this.registry };
    } catch (error) {
      return {
        ok: false,
        code: isTimeoutOrAbortError(error) ? "timeout" : "network_error",
        detail: error instanceof Error ? error.message : String(error),
        registry: await this.ensureFallbackRegistry(),
      };
    }
  }
}
