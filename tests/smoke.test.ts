import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { builtinModules, createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { testRender } from "@opentui/solid";
import * as pluginRpc from "@opencode/plugin/rpc";
import { Window } from "happy-dom";
import { ZeroRpc } from "../src/rpc/contract.ts";
import { parseCliArgs, summarizeZeroState } from "../scripts/live-smoke.ts";
import serverPlugin from "../src/server/index.ts";
import {
  classifyTier,
  evaluatePolicyVisibility,
  extractModelCost,
  groupAndSortCatalog,
  isFreePromotion,
  normalizeCatalogEntry,
  normalizeFamilyId,
  selectFailoverCandidate,
} from "../src/shared/catalog.ts";
import {
  DEFAULT_ZERO_POLICY,
  type FamilyMeta,
  type ProviderMeta,
  type RawModelInput,
  type ZeroState,
} from "../src/shared/types.ts";
import tuiPlugin from "../src/tui/index.tsx";

const ROOT = resolve(import.meta.dir, "..");

const ALLOWED_GUI_EXTERNALS: ReadonlySet<string> = new Set([
  "effect",
  "@opencode/plugin/gui",
  "@opencode/plugin/gui/main",
  "@opencode/plugin/rpc",
  "@opencode/schema/rpc",
  "@opencode/client",
  "@opencode/client/effect",
  "solid-js",
  "solid-js/web",
  "solid-js/store",
  "@opencode/plugin/gui/file",
  "@opencode/plugin/gui/review",
  "@opencode/plugin/gui/browser",
  "@opencode/client/solid",
  "electron",
]);

const NODE_BUILTINS: ReadonlySet<string> = new Set([
  ...builtinModules,
  ...builtinModules.map((mod) => (mod.startsWith("node:") ? mod : `node:${mod}`)),
]);

interface JsonSchemaNode {
  readonly $ref?: string;
  readonly $defs?: Readonly<Record<string, JsonSchemaNode>>;
  readonly oneOf?: readonly JsonSchemaNode[];
  readonly type?: string;
  readonly const?: unknown;
  readonly enum?: readonly unknown[];
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
  readonly properties?: Readonly<Record<string, JsonSchemaNode>>;
  readonly items?: JsonSchemaNode;
  readonly minItems?: number;
  readonly uniqueItems?: boolean;
  readonly minLength?: number;
  readonly minimum?: number;
  readonly pattern?: string;
  readonly format?: string;
}

function resolveRef(root: JsonSchemaNode, ref: string): JsonSchemaNode {
  if (!ref.startsWith("#/$defs/")) throw new Error(`Unsupported $ref: ${ref}`);
  const target = root.$defs?.[ref.slice("#/$defs/".length)];
  if (target === undefined) throw new Error(`Missing schema definition: ${ref}`);
  return target;
}

function validateAgainstSchema(
  value: unknown,
  node: JsonSchemaNode,
  root: JsonSchemaNode,
  path: string,
): string[] {
  const target = node.$ref !== undefined ? resolveRef(root, node.$ref) : node;
  const errors: string[] = [];

  if (target.oneOf !== undefined) {
    const matches = target.oneOf.filter((b) => validateAgainstSchema(value, b, root, path).length === 0);
    if (matches.length !== 1) errors.push(`${path}: expected 1 oneOf match, got ${matches.length}`);
    return errors;
  }
  if (target.const !== undefined && value !== target.const) errors.push(`${path}: const mismatch`);
  if (target.enum !== undefined && !target.enum.includes(value)) errors.push(`${path}: enum mismatch`);

  if (target.type === "string") {
    if (typeof value !== "string") return [...errors, `${path}: expected string`];
    if (target.minLength !== undefined && value.length < target.minLength) errors.push(`${path}: minLength`);
    if (target.pattern !== undefined && !new RegExp(target.pattern).test(value)) errors.push(`${path}: pattern`);
    if (target.format === "uri") {
      try {
        new URL(value);
      } catch {
        errors.push(`${path}: invalid uri`);
      }
    }
    if (target.format === "date-time" && Number.isNaN(Date.parse(value))) errors.push(`${path}: invalid date-time`);
  } else if (target.type === "boolean") {
    if (typeof value !== "boolean") errors.push(`${path}: expected boolean`);
  } else if (target.type === "integer") {
    if (typeof value !== "number" || !Number.isInteger(value)) return [...errors, `${path}: expected integer`];
    if (target.minimum !== undefined && value < target.minimum) errors.push(`${path}: minimum`);
  } else if (target.type === "array") {
    if (!Array.isArray(value)) return [...errors, `${path}: expected array`];
    if (target.minItems !== undefined && value.length < target.minItems) errors.push(`${path}: minItems`);
    if (target.uniqueItems === true && new Set(value.map((i) => JSON.stringify(i))).size !== value.length) {
      errors.push(`${path}: uniqueItems`);
    }
    if (target.items !== undefined) {
      for (let i = 0; i < value.length; i += 1) {
        errors.push(...validateAgainstSchema(value[i], target.items, root, `${path}[${i}]`));
      }
    }
  } else if (target.type === "object") {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return [...errors, `${path}: expected object`];
    const record = value as Record<string, unknown>;
    for (const reqKey of target.required ?? []) {
      if (!(reqKey in record)) errors.push(`${path}: missing "${reqKey}"`);
    }
    if (target.additionalProperties === false && target.properties !== undefined) {
      for (const key of Object.keys(record)) {
        if (!(key in target.properties)) errors.push(`${path}: unexpected "${key}"`);
      }
    }
    for (const [key, propSchema] of Object.entries(target.properties ?? {})) {
      if (key in record) errors.push(...validateAgainstSchema(record[key], propSchema, root, `${path}.${key}`));
    }
  }
  return errors;
}

function makeZeroState(overrides: Partial<ZeroState> = {}): ZeroState {
  return {
    policy: DEFAULT_ZERO_POLICY,
    registryVersion: "1.0.0",
    registrySource: "embedded",
    registryUpdatedAt: "2026-01-01T00:00:00Z",
    totalModels: 4,
    visibleModels: 2,
    activeCooldowns: [],
    recentFailovers: [],
    ...overrides,
  };
}

const SAMPLE_COOLDOWN = {
  key: "openrouter/google/gemma-4-31b-it:free",
  providerID: "openrouter",
  modelID: "google/gemma-4-31b-it:free",
  reason: "http_429",
  startedAt: 1000,
  expiresAt: 61_000,
  hitCount: 1,
} as const;

describe("package.json 4-part exports", () => {
  test("exports ., ./tui, ./gui-experimental, and ./rpc resolve to existing files", () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as {
      readonly exports?: Readonly<Record<string, string>>;
    };
    expect(pkg.exports).toBeDefined();
    for (const key of [".", "./tui", "./gui-experimental", "./rpc"] as const) {
      const target = pkg.exports?.[key];
      expect(typeof target).toBe("string");
      expect(existsSync(resolve(ROOT, target as string))).toBe(true);
    }
  });
});

describe("curated registry schemas and seed data", () => {
  const schema = JSON.parse(readFileSync(resolve(ROOT, "registry/schema.json"), "utf8")) as JsonSchemaNode;

  test("registry/providers.json validates against registry/schema.json with 21 unique providers", () => {
    const doc = JSON.parse(readFileSync(resolve(ROOT, "registry/providers.json"), "utf8")) as {
      readonly providers: readonly ProviderMeta[];
    };
    expect(validateAgainstSchema(doc, schema, schema, "providers.json")).toEqual([]);
    expect(doc.providers.length).toBe(21);
    expect(new Set(doc.providers.map((p) => p.id)).size).toBe(21);
  });

  test("registry/families.json validates against registry/schema.json with 53 unique families", () => {
    const doc = JSON.parse(readFileSync(resolve(ROOT, "registry/families.json"), "utf8")) as {
      readonly families: readonly FamilyMeta[];
    };
    expect(validateAgainstSchema(doc, schema, schema, "families.json")).toEqual([]);
    expect(doc.families.length).toBe(53);
    expect(new Set(doc.families.map((f) => f.id)).size).toBe(53);
  });
});

describe("src/shared/catalog.ts normalizer & policy filter", () => {
  const seedProviders = (
    JSON.parse(readFileSync(resolve(ROOT, "registry/providers.json"), "utf8")) as {
      readonly providers: readonly ProviderMeta[];
    }
  ).providers;
  const seedFamilies = (
    JSON.parse(readFileSync(resolve(ROOT, "registry/families.json"), "utf8")) as {
      readonly families: readonly FamilyMeta[];
    }
  ).families;

  test("normalizes canonical family IDs and strips routing/quant/date suffixes and empty path segments", () => {
    expect(normalizeFamilyId("google/gemma-4-31b-it:free", undefined, seedFamilies)).toBe("gemma-4-31b-it");
    expect(normalizeFamilyId("nvidia/nemotron-3-ultra-550b-a55b-fp8", undefined, seedFamilies)).toBe("nemotron-3-ultra-550b-a55b");
    expect(normalizeFamilyId("google/gemma-4-31b-it/", undefined, seedFamilies)).toBe("gemma-4-31b-it");
    expect(normalizeFamilyId("   ")).toBe("unknown");
  });

  test("detects free promotions and evaluates array-based Model.Info.cost tiers", () => {
    const promoModel: RawModelInput = {
      id: "acme/promo-model",
      providerID: "openrouter",
      cost: [{ input: 1.5, output: 3.0 }],
      experimental: { promotion: { factor: 0, until: "2026-12-31" } },
    };
    expect(isFreePromotion(promoModel)).toBe(true);
    expect(classifyTier(promoModel)).toBe("promo_free");

    const tiered = extractModelCost([
      { input: 0, output: 0, tier: { type: "context", size: 0 } },
      { input: 0.2, output: 0.4, contextOver: 128000 },
    ]);
    expect(tiered.hasCostData).toBe(true);
    expect(tiered.input).toBe(0);
    expect(tiered.isZeroCost).toBe(false);
  });

  test("hides billable models under default $0 policy and respects priceCeiling & pinnedModels", () => {
    const freeModel: RawModelInput = {
      id: "google/gemma-4-31b-it:free",
      providerID: "openrouter",
      contextLimit: 131072,
      cost: [{ input: 0, output: 0 }],
    };
    const lowCostModel: RawModelInput = {
      id: "deepseek/deepseek-v3",
      providerID: "openrouter",
      contextLimit: 65536,
      cost: [{ input: 0.14, output: 0.24 }],
    };
    const opts = { providers: seedProviders, families: seedFamilies };
    const freeEntry = normalizeCatalogEntry(freeModel, DEFAULT_ZERO_POLICY, opts);
    const lowHidden = normalizeCatalogEntry(lowCostModel, DEFAULT_ZERO_POLICY, opts);
    const lowAllowed = normalizeCatalogEntry(lowCostModel, { ...DEFAULT_ZERO_POLICY, priceCeiling: "0.25" }, opts);
    const paidPinned = evaluatePolicyVisibility(
      {
        key: "openrouter/anthropic/claude-sonnet-4",
        providerID: "openrouter",
        modelID: "anthropic/claude-sonnet-4",
        tier: "paid",
        isFreePromotion: false,
        effectiveCostPerMillion: 15.0,
      },
      { ...DEFAULT_ZERO_POLICY, pinnedModels: ["openrouter/anthropic/claude-sonnet-4"] },
    );

    expect(freeEntry.visible).toBe(true);
    expect(freeEntry.tier).toBe("free");
    expect(lowHidden.visible).toBe(false);
    expect(lowHidden.visibilityReason).toBe("billable_hidden");
    expect(lowAllowed.visible).toBe(true);
    expect(lowAllowed.visibilityReason).toBe("within_price_ceiling");
    expect(paidPinned.visible).toBe(true);
    expect(paidPinned.reason).toBe("pinned");
  });

  test("groups by family and selects healthy same-family failover sibling", () => {
    const opts = { providers: seedProviders, families: seedFamilies };
    const primary = normalizeCatalogEntry(
      { id: "google/gemma-4-31b-it:free", providerID: "openrouter", contextLimit: 131072, cost: [{ input: 0, output: 0 }] },
      DEFAULT_ZERO_POLICY,
      opts,
    );
    const sibling = normalizeCatalogEntry(
      { id: "gemma-4-31b-it", providerID: "google-ai-studio", contextLimit: 131072, cost: [{ input: 0, output: 0 }] },
      DEFAULT_ZERO_POLICY,
      opts,
    );

    const groups = groupAndSortCatalog([primary, sibling], "family", "context_desc");
    expect(groups.length).toBe(1);
    expect(groups[0]?.id).toBe("gemma-4-31b-it");
    expect(groups[0]?.poolSize).toBe(2);
    expect(selectFailoverCandidate([primary, sibling], primary.key, new Set<string>())?.key).toBe(sibling.key);
  });
});

describe("src/rpc/contract.ts Standard Schema validation", () => {
  test("validates setPolicy, setDefaultModel, and getState schemas", async () => {
    expect(ZeroRpc.id).toBe("opencode-zero");
    const validPatch = await ZeroRpc.methods.setPolicy.input["~standard"].validate({
      enabled: false,
      priceCeiling: "0.25",
      pinnedModels: ["openrouter/google/gemma-4-31b-it:free"],
      blockedProviders: ["zenmux"],
    });
    expect("value" in validPatch).toBe(true);

    const invalidPatch = await ZeroRpc.methods.setPolicy.input["~standard"].validate({ enabled: "yes" });
    expect("issues" in invalidPatch).toBe(true);

    const validDefault = await ZeroRpc.methods.setDefaultModel.input["~standard"].validate({
      providerID: "openrouter",
      modelID: "google/gemma-4-31b-it:free",
    });
    expect("value" in validDefault).toBe(true);

    const validState = await ZeroRpc.methods.getState.output["~standard"].validate(makeZeroState());
    expect("value" in validState).toBe(true);
  });
});

describe("src/server/index.ts runtime behavior", () => {
  test("hydrates persisted policy, rejects malformed cached registry, transforms catalog, and handles 429 failover", async () => {
    const store = new Map<string, unknown>([
      ["zero:policy", { enabled: true, priceCeiling: "0.10", pinnedModels: [], blockedProviders: [] }],
      ["zero:registry", { schemaVersion: "0.1.0", updatedAt: "2026-01-01T00:00:00Z", source: "cache", providers: "bad", families: [] }],
    ]);

    const makeRawModel = (providerID: string, id: string, input: number, output: number) => ({
      id,
      providerID,
      name: id,
      cost: [{ input, output, cache: { read: 0, write: 0 } }],
      limit: { context: 131072, output: 8192 },
      capabilities: { tools: true, input: ["text"] },
      time: { released: 0 },
      variants: [],
    });

    const models = [
      makeRawModel("openrouter", "google/gemma-4-31b-it:free", 0, 0),
      makeRawModel("google-ai-studio", "gemma-4-31b-it", 0, 0),
      makeRawModel("openrouter", "anthropic/claude-sonnet-4", 3, 15),
    ];

    let transformFn: ((editor: unknown) => void) | undefined;
    let rpcHandlers: Record<string, (input: unknown, context: unknown) => Promise<unknown>> = {};
    let retryHandler: ((input: unknown) => Promise<void>) | undefined;
    const emittedEvents: Array<{ readonly name: string; readonly payload: unknown }> = [];
    const switchedModels: Array<Record<string, unknown>> = [];
    let defaultSetCall: { readonly providerID: string; readonly modelID: string } | undefined;

    const fakeCtx = {
      storage: {
        get: async (key: string) => store.get(key),
        set: async (key: string, value: unknown) => {
          store.set(key, value);
        },
        remove: async (key: string) => {
          store.delete(key);
        },
        scan: async (options?: { readonly prefix?: string }) => {
          const prefix = options?.prefix ?? "";
          const entries = Array.from(store.entries())
            .filter(([key]) => key.startsWith(prefix))
            .map(([key, value]) => ({ key, value }));
          return { entries };
        },
      },
      model: {
        transform: async (fn: (editor: unknown) => void) => {
          transformFn = fn;
          return { dispose: async () => undefined };
        },
        reload: async () => {
          if (transformFn === undefined) return;
          const enabledState = new Map<string, boolean>();
          transformFn({
            list: () => models,
            update: (providerID: string, modelID: string, fn: (draft: { enabled: boolean }) => void) => {
              const draft = { enabled: true };
              fn(draft);
              enabledState.set(`${providerID}/${modelID}`, draft.enabled);
            },
            default: {
              set: (providerID: string, modelID: string) => {
                defaultSetCall = { providerID, modelID };
              },
            },
          });
          expect(enabledState.get("openrouter/anthropic/claude-sonnet-4")).toBe(false);
          expect(enabledState.get("openrouter/google/gemma-4-31b-it:free")).toBe(true);
        },
      },
      rpc: {
        register: async (_def: unknown, handlers: Record<string, (input: unknown, context: unknown) => Promise<unknown>>) => {
          rpcHandlers = handlers;
          return {
            events: {
              emit: async (name: string, payload: unknown) => {
                emittedEvents.push({ name, payload });
              },
            },
            dispose: async () => undefined,
          };
        },
      },
      session: {
        switchModel: async (input: Record<string, unknown>) => {
          switchedModels.push(input);
        },
        hook: async (_name: string, handler: (input: unknown) => Promise<void>) => {
          retryHandler = handler;
          return { dispose: async () => undefined };
        },
      },
    };

    const cleanup = await serverPlugin.setup(fakeCtx as unknown as Parameters<typeof serverPlugin.setup>[0]);

    const state = (await rpcHandlers.getState?.({}, {})) as ZeroState;
    expect(state.policy.enabled).toBe(true);
    expect(state.policy.priceCeiling).toBe("0.10");
    expect(state.registrySource).toBe("embedded");
    expect(state.visibleModels).toBe(2);
    expect(state.totalModels).toBe(3);

    await rpcHandlers.setDefaultModel?.(
      { providerID: "openrouter", modelID: "google/gemma-4-31b-it:free" },
      { error: (code: string, msg: string) => ({ code, msg }) },
    );
    expect(defaultSetCall).toEqual({ providerID: "openrouter", modelID: "google/gemma-4-31b-it:free" });

    await retryHandler?.({
      sessionID: "sess-1",
      model: { providerID: "openrouter", id: "google/gemma-4-31b-it:free" },
      error: { status: 429, message: "rate limited", retryAfterMs: 30_000 },
    });
    expect(switchedModels).toEqual([{ sessionID: "sess-1", model: { providerID: "google-ai-studio", id: "gemma-4-31b-it" } }]);
    expect(emittedEvents.some((ev) => ev.name === "failoverTriggered")).toBe(true);

    if (typeof cleanup === "function") await cleanup();
  });
});

describe("src/gui/index.tsx & src/tui/index.tsx shells", () => {
  let happyWindow: Window | undefined;
  let prevDocument: typeof globalThis.document | undefined;
  let prevWindow: typeof globalThis.window | undefined;
  let prevHTMLElement: typeof globalThis.HTMLElement | undefined;

  beforeAll(() => {
    const buildProc = Bun.spawnSync(["bun", "run", "build"], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    expect(buildProc.exitCode).toBe(0);
    happyWindow = new Window();
    prevDocument = globalThis.document;
    prevWindow = globalThis.window;
    prevHTMLElement = globalThis.HTMLElement;
    Object.assign(globalThis, { window: happyWindow, document: happyWindow.document, HTMLElement: happyWindow.HTMLElement });
  });

  afterAll(() => {
    Object.assign(globalThis, { window: prevWindow, document: prevDocument, HTMLElement: prevHTMLElement });
    void happyWindow?.close();
  });

  test("GUI plugin registers Panel, ComposerPill, Command (/zero), and SettingsPage and reflects live state", async () => {
    const bundleSource = readFileSync(resolve(ROOT, "dist/gui-experimental.cjs"), "utf8");
    const nodeRequire = createRequire(import.meta.url);
    const tokens = {
      Panel: { kind: "registry", id: "panel" } as const,
      ComposerPill: { kind: "registry", id: "composer.pill" } as const,
      Command: { kind: "registry", id: "command" } as const,
      SettingsPage: { kind: "registry", id: "settings.page" } as const,
    };
    const solidClient = nodeRequire(resolve(ROOT, "node_modules/solid-js/dist/solid.cjs")) as unknown;
    const solidWebClient = nodeRequire(resolve(ROOT, "node_modules/solid-js/web/dist/web.cjs")) as {
      readonly render: (code: () => unknown, element: HTMLElement) => () => void;
    };
    const customRequire = (spec: string): unknown => {
      if (spec === "@opencode/plugin/gui") return { Plugin: { define: <T>(d: T): T => d }, ...tokens };
      if (spec === "@opencode/plugin/rpc") return pluginRpc;
      if (spec === "solid-js") return solidClient;
      if (spec === "solid-js/web") return solidWebClient;
      return nodeRequire(spec);
    };
    const cjsModule: { exports: unknown } = { exports: {} };
    (new Function("require", "module", "exports", bundleSource) as (r: (s: string) => unknown, m: { exports: unknown }, e: unknown) => void)(
      customRequire,
      cjsModule,
      cjsModule.exports,
    );
    const guiPlugin = (cjsModule.exports as { readonly default?: { readonly setup?: (ctx: unknown) => (() => void) | void } }).default;
    expect(guiPlugin).toBeDefined();
    if (guiPlugin === undefined) return;
    expect("id" in guiPlugin).toBe(false);

    const initialState = makeZeroState({ totalModels: 5, visibleModels: 3 });
    const updatedState = makeZeroState({
      totalModels: 5,
      visibleModels: 3,
      defaultModel: { providerID: "openrouter", modelID: "google/gemma-4-31b-it:free" },
      activeCooldowns: [SAMPLE_COOLDOWN],
    });

    const contributions = new Map<unknown, unknown>();
    const listeners = new Map<string, (event: { readonly data: unknown }) => void>();
    const dialogRenderers: Array<(handle: { readonly close: () => void }) => unknown> = [];
    const seenBusyValues: boolean[] = [];

    const makeDomComponent = (tag: string) => (props: Record<string, unknown>) => {
      if (typeof props.busy === "boolean") seenBusyValues.push(props.busy);
      if (typeof props.disabled === "boolean") seenBusyValues.push(props.disabled);
      const el = document.createElement(tag);
      if (typeof props.title === "string") el.appendChild(document.createTextNode(`${props.title} `));
      const appendVal = (val: unknown): void => {
        if (val === null || val === undefined || typeof val === "boolean") return;
        if (typeof val === "string" || typeof val === "number") el.appendChild(document.createTextNode(String(val)));
        else if (Array.isArray(val)) val.forEach(appendVal);
        else if (typeof val === "function") appendVal((val as () => unknown)());
        else if (typeof val === "object" && "nodeType" in val) el.appendChild(val as Node);
      };
      appendVal(props.children);
      appendVal(props.footer);
      appendVal(props.actions);
      return el;
    };

    const cleanup = guiPlugin.setup?.({
      id: "@agyis-labs/opencode-zero",
      signal: new AbortController().signal,
      add: (registry: unknown, item: unknown) => {
        contributions.set(registry, item);
        return () => contributions.delete(registry);
      },
      client: {
        rpc: () => ({
          getState: async () => initialState,
          setPolicy: async () => initialState,
          syncRegistry: async () => ({ updated: false, source: "embedded", schemaVersion: "1.0.0", providerCount: 21, familyCount: 53 }),
          events: {
            on: (name: string, cb: (event: { readonly data: unknown }) => void) => {
              listeners.set(name, cb);
              return () => listeners.delete(name);
            },
          },
        }),
      },
      dialogs: {
        open: (renderFn: (handle: { readonly close: () => void }) => unknown) => {
          dialogRenderers.push(renderFn);
          return { close: () => undefined };
        },
      },
      layout: { settings: () => undefined },
      toast: { show: () => ({ dismiss: () => undefined }) },
      ui: {
        Dialog: makeDomComponent("section"),
        Button: makeDomComponent("button"),
        Switch: makeDomComponent("div"),
        Select: makeDomComponent("div"),
        SettingsLayout: makeDomComponent("section"),
        SettingsSection: makeDomComponent("section"),
        SettingsRow: makeDomComponent("div"),
      },
    });
    await Promise.resolve();

    const panel = contributions.get(tokens.Panel) as {
      readonly region: string;
      readonly list: (input: { readonly open: readonly string[] }) => ReadonlyArray<{ readonly id: string; readonly draggable?: boolean }>;
      readonly render: (props: Record<string, unknown>) => unknown;
    };
    expect(panel.region).toBe("side");
    expect(panel.list({ open: ["workspace"] })[0]?.draggable).toBe(true);

    const panelEl = document.createElement("div");
    const disposePanel = solidWebClient.render(() => panel.render({}), panelEl);
    expect(panelEl.textContent ?? "").toContain("Not set");
    expect(panelEl.textContent ?? "").not.toContain("Active Cooldowns");
    disposePanel();

    const command = contributions.get(tokens.Command) as { readonly slash?: { readonly name: string }; readonly run: () => void };
    expect(command.slash?.name).toBe("zero");
    command.run();
    const dialogEl = document.createElement("div");
    const disposeDialog = solidWebClient.render(() => dialogRenderers[0]?.({ close: () => undefined }), dialogEl);
    expect(seenBusyValues.length).toBeGreaterThan(0);
    expect(seenBusyValues.every((flag) => flag === false)).toBe(true);
    disposeDialog();

    listeners.get("stateChanged")?.({ data: { reason: "test", state: updatedState } });
    const updatedPanelEl = document.createElement("div");
    const disposeUpdated = solidWebClient.render(() => panel.render({}), updatedPanelEl);
    expect(updatedPanelEl.textContent ?? "").toContain("openrouter/google/gemma-4-31b-it:free");
    expect(updatedPanelEl.textContent ?? "").toContain("Active Cooldowns");
    disposeUpdated();

    const pill = contributions.get(tokens.ComposerPill) as { readonly show: (i: Record<string, unknown>) => { readonly tone?: string } | undefined };
    expect(pill.show({})?.tone).toBe("warning");
    const settings = contributions.get(tokens.SettingsPage) as { readonly id: string; readonly title: string };
    expect(settings.id).toBe("zero");
    expect(settings.title).toBe("Zero");

    if (typeof cleanup === "function") cleanup();
  });

  test("TUI plugin registers keymap layer, footer status slot, session panel slot, and router page", async () => {
    const initialState = makeZeroState();
    const cooldownState = makeZeroState({ activeCooldowns: [SAMPLE_COOLDOWN] });
    const slots = new Map<string, (input: Record<string, unknown>) => unknown>();
    const routes = new Map<string, () => unknown>();
    const listeners = new Map<string, (event: { readonly data: unknown }) => void>();
    let keymapLayer: { readonly commands?: ReadonlyArray<{ readonly slash?: { readonly name: string } }> } | undefined;

    expect(tuiPlugin.id).toBe("@agyis-labs/opencode-zero");
    const cleanup = await tuiPlugin.setup({
      client: {
        rpc: () => ({
          getState: async () => initialState,
          setPolicy: async () => initialState,
          events: {
            on: (name: string, cb: (event: { readonly data: unknown }) => void) => {
              listeners.set(name, cb);
              return () => listeners.delete(name);
            },
          },
        }),
      },
      keymap: {
        layer: (factory: () => { readonly commands?: ReadonlyArray<{ readonly slash?: { readonly name: string } }> }) => {
          keymapLayer = factory();
        },
      },
      ui: {
        toast: { show: () => undefined },
        panel: { open: () => true },
        router: {
          register: (page: { readonly name: string; readonly render: () => unknown }) => {
            routes.set(page.name, page.render);
            return () => routes.delete(page.name);
          },
          navigate: () => undefined,
        },
        slot: (claim: { readonly append?: string; readonly render: (input: Record<string, unknown>) => unknown }) => {
          if (claim.append !== undefined) slots.set(claim.append, claim.render);
          return () => {
            if (claim.append !== undefined) slots.delete(claim.append);
          };
        },
      },
    } as unknown as Parameters<typeof tuiPlugin.setup>[0]);
    await Promise.resolve();

    expect(keymapLayer?.commands?.some((cmd) => cmd.slash?.name === "zero")).toBe(true);
    expect(routes.has("zero")).toBe(true);

    const footerRender = slots.get("prompt.footer.status");
    const panelRender = slots.get("session.panel");

    const footerZeroTest = await testRender(() => footerRender?.({ mode: "normal", showDetails: true }) as never, { width: 80, height: 6 });
    await footerZeroTest.renderOnce();
    expect(footerZeroTest.captureCharFrame()).toContain("[Zero $0 · 2/4]");
    expect(footerZeroTest.captureCharFrame()).not.toContain("cd");
    footerZeroTest.renderer.destroy();

    listeners.get("stateChanged")?.({ data: { reason: "cooldown", state: cooldownState } });
    const footerCdTest = await testRender(() => footerRender?.({ mode: "normal", showDetails: true }) as never, { width: 80, height: 6 });
    await footerCdTest.renderOnce();
    expect(footerCdTest.captureCharFrame()).toContain("1 cd");
    footerCdTest.renderer.destroy();

    expect(panelRender?.({ name: "other", sessionID: "s1" })).toBeNull();
    const panelTest = await testRender(() => panelRender?.({ name: "zero", sessionID: "s1" }) as never, { width: 80, height: 12 });
    await panelTest.renderOnce();
    expect(panelTest.captureCharFrame()).toContain("OpenCode Zero ($0 Workspace)");
    panelTest.renderer.destroy();

    if (typeof cleanup === "function") await cleanup();
  });
});

describe("scripts/check-fitness.ts and dist/gui-experimental.cjs bundle externals", () => {
  test("scripts/check-fitness.ts passes on workspace source files and handles missing src/ and non-TS files", () => {
    const proc = Bun.spawnSync(["bun", "run", "scripts/check-fitness.ts"], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    expect(proc.exitCode).toBe(0);
    expect(proc.stdout.toString("utf8")).toContain("Fitness check PASSED");

    const emptyRoot = mkdtempSync(join(tmpdir(), "opencode-zero-fitness-empty-"));
    try {
      const emptyProc = Bun.spawnSync(["bun", "run", "scripts/check-fitness.ts", emptyRoot], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
      expect(emptyProc.exitCode).toBe(0);
      expect(emptyProc.stdout.toString("utf8")).toContain("0 source files checked");
    } finally {
      rmSync(emptyRoot, { recursive: true, force: true });
    }

    const mixedRoot = mkdtempSync(join(tmpdir(), "opencode-zero-fitness-mixed-"));
    try {
      mkdirSync(join(mixedRoot, "src/shared"), { recursive: true });
      writeFileSync(join(mixedRoot, "src/shared/ok.ts"), "export const ok = 1;\n", "utf8");
      writeFileSync(join(mixedRoot, "src/shared/notes.txt"), "not a typescript file\n", "utf8");
      const mixedProc = Bun.spawnSync(["bun", "run", "scripts/check-fitness.ts", mixedRoot], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
      expect(mixedProc.exitCode).toBe(0);
      expect(mixedProc.stdout.toString("utf8")).toContain("1 source files checked");
    } finally {
      rmSync(mixedRoot, { recursive: true, force: true });
    }
  });

  test("dist/gui-experimental.cjs exists after build and only requires the 14 host-provided externals, electron, or Node builtins", () => {
    const bundlePath = resolve(ROOT, "dist/gui-experimental.cjs");
    expect(existsSync(bundlePath)).toBe(true);
    const bundleSource = readFileSync(bundlePath, "utf8");
    const found: string[] = [];
    const disallowed: string[] = [];

    for (const match of bundleSource.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)) {
      const spec = match[1];
      if (spec === undefined) continue;
      found.push(spec);
      if (!ALLOWED_GUI_EXTERNALS.has(spec) && !NODE_BUILTINS.has(spec)) disallowed.push(spec);
    }
    expect(found.length).toBeGreaterThan(0);
    expect(disallowed).toEqual([]);
  });

  test("scripts/live-smoke.ts parses CLI flags, summarizes ZeroState, and passes --help and hermetic --daemon smoke", async () => {
    expect(parseCliArgs([])).toEqual({ standalone: true, daemon: false, serverUrl: "http://127.0.0.1:4096", help: false });
    expect(parseCliArgs(["--daemon", "--server", "http://127.0.0.1:4999/"])).toEqual({
      standalone: false,
      daemon: true,
      serverUrl: "http://127.0.0.1:4999",
      help: false,
    });
    expect(parseCliArgs(["--help"]).help).toBe(true);
    expect(() => parseCliArgs(["--server"])).toThrow("Missing URL after --server");
    expect(() => parseCliArgs(["--bogus"])).toThrow("Unknown argument: --bogus");
    expect(summarizeZeroState({ data: { policy: DEFAULT_ZERO_POLICY, registryVersion: "1.0.0", registrySource: "embedded", totalModels: 10, visibleModels: 4, activeCooldowns: [] } })).toContain("includePlanIncluded=false");

    const helpProc = Bun.spawnSync(["bun", "run", "scripts/live-smoke.ts", "--help"], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    expect(helpProc.exitCode).toBe(0);
    expect(helpProc.stdout.toString("utf8")).toContain("Usage: bun run live-smoke");

    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/api/plugin") return Response.json({ data: [{ id: "@agyis-labs/opencode-zero" }] });
        if (path === "/api/rpc/opencode-zero/getState") {
          return Response.json({ data: { policy: DEFAULT_ZERO_POLICY, registryVersion: "1.0.0", registrySource: "embedded", totalModels: 5, visibleModels: 3, activeCooldowns: [] } });
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    try {
      const proc = Bun.spawn(["bun", "run", "scripts/live-smoke.ts", "--daemon", `--server=http://127.0.0.1:${server.port}`], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
      expect(await proc.exited).toBe(0);
      const stdout = await new Response(proc.stdout).text();
      expect(stdout).toContain("[daemon] PASS");
      expect(stdout).toContain("plugins=1");
      expect(stdout).toContain("includePlanIncluded=false");
    } finally {
      server.stop(true);
    }
  });
});
