import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export interface CliOptions {
  readonly standalone: boolean;
  readonly daemon: boolean;
  readonly serverUrl?: string;
  readonly serviceFile?: string;
  readonly help: boolean;
}

export interface DaemonDiscoveryOptions {
  readonly serverUrl?: string;
  readonly serviceFile?: string;
}

export interface DaemonConnection {
  readonly serverUrl: string;
  readonly password?: string;
  readonly urlSource: "cli" | "env" | "service-file" | "default";
  readonly passwordSource?: "env" | "service-file" | "config-file";
  readonly serviceFilePath?: string;
}

const ROOT = resolve(import.meta.dir, "..");
const DEFAULT_SERVER_URL = "http://127.0.0.1:4096";
const REQUEST_TIMEOUT_MS = 5_000;

function printUsage(): void {
  console.log(
    [
      "Usage: bun run live-smoke [--standalone] [--daemon] [--server <url>] [--service-file <path>]",
      "",
      "Options:",
      "  --standalone           Run isolated OpenCode v2.5.1 CLI smoke check with temp OPENCODE_CONFIG (default)",
      "  --daemon               Query a running OpenCode server (/api/plugin and /api/rpc/opencode-zero/getState)",
      "  --server <url>         OpenCode server base URL for --daemon (overrides OPENCODE_SERVER_URL and service.json)",
      "  --service-file <path>  Path to OpenCode service.json (default: $XDG_STATE_HOME/opencode/service.json)",
      "  --help, -h             Show this help message",
      "",
      "Daemon auth discovery:",
      "  Password precedence: OPENCODE_SERVER_PASSWORD > OPENCODE_PASSWORD > service.json > $XDG_CONFIG_HOME/opencode/service.json",
    ].join("\n"),
  );
}

function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function nonEmptyTrimmed(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function nonEmptyPassword(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  return value.trim().length > 0 ? value : undefined;
}

export function parseCliArgs(argv: readonly string[]): CliOptions {
  let standalone = false;
  let daemon = false;
  let help = false;
  let serverUrl: string | undefined;
  let serviceFile: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--standalone") {
      standalone = true;
    } else if (arg === "--daemon") {
      daemon = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--server") {
      const next = argv[i + 1];
      if (next === undefined || next.trim().length === 0 || next.startsWith("-")) {
        throw new Error("Missing URL after --server");
      }
      serverUrl = normalizeServerUrl(next);
      i += 1;
    } else if (arg?.startsWith("--server=")) {
      const value = arg.slice("--server=".length).trim();
      if (value.length === 0) {
        throw new Error("Missing URL after --server");
      }
      serverUrl = normalizeServerUrl(value);
    } else if (arg === "--service-file") {
      const next = argv[i + 1];
      if (next === undefined || next.trim().length === 0 || next.startsWith("-")) {
        throw new Error("Missing path after --service-file");
      }
      serviceFile = next.trim();
      i += 1;
    } else if (arg?.startsWith("--service-file=")) {
      const value = arg.slice("--service-file=".length).trim();
      if (value.length === 0) {
        throw new Error("Missing path after --service-file");
      }
      serviceFile = value;
    } else if (arg !== undefined) {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!standalone && !daemon && !help) {
    standalone = true;
  }

  return {
    standalone,
    daemon,
    help,
    ...(serverUrl !== undefined ? { serverUrl } : {}),
    ...(serviceFile !== undefined ? { serviceFile } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readServiceJson(filePath: string, required: boolean): Record<string, unknown> | undefined {
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch (error: unknown) {
    if (!required) {
      return undefined;
    }
    const code = isRecord(error) && typeof error["code"] === "string" ? error["code"] : undefined;
    if (code === "ENOENT") {
      throw new Error(`Service file not found: ${filePath}`);
    }
    throw new Error(
      code !== undefined
        ? `Unable to read service file (${code}): ${filePath}`
        : `Unable to read service file: ${filePath}`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    if (!required) {
      return undefined;
    }
    throw new Error(`Invalid JSON in service file: ${filePath}`);
  }

  if (!isRecord(parsed)) {
    if (!required) {
      return undefined;
    }
    throw new Error(`Service file must contain a JSON object: ${filePath}`);
  }

  return parsed;
}

export function discoverDaemonConnection(
  options: DaemonDiscoveryOptions,
  env: Readonly<Record<string, string | undefined>> = process.env,
): DaemonConnection {
  let stateServiceData: Record<string, unknown> | undefined;
  let serviceFilePath: string | undefined;

  if (options.serviceFile !== undefined) {
    const explicitPath = options.serviceFile.trim();
    if (explicitPath.length === 0) {
      throw new Error("Service file path must not be empty");
    }
    stateServiceData = readServiceJson(explicitPath, true);
    serviceFilePath = explicitPath;
  } else {
    const xdgStateHome = nonEmptyTrimmed(env["XDG_STATE_HOME"]);
    const home = nonEmptyTrimmed(env["HOME"]);
    const implicitStatePath =
      xdgStateHome !== undefined
        ? join(xdgStateHome, "opencode", "service.json")
        : home !== undefined
          ? join(home, ".local", "state", "opencode", "service.json")
          : undefined;
    if (implicitStatePath !== undefined) {
      stateServiceData = readServiceJson(implicitStatePath, false);
      if (stateServiceData !== undefined) {
        serviceFilePath = implicitStatePath;
      }
    }
  }

  const cliServerUrl = nonEmptyTrimmed(options.serverUrl);
  const envServerUrl = nonEmptyTrimmed(env["OPENCODE_SERVER_URL"]);
  const stateServerUrl = nonEmptyTrimmed(stateServiceData?.["url"]);

  let serverUrl: string;
  let urlSource: DaemonConnection["urlSource"];
  if (cliServerUrl !== undefined) {
    serverUrl = normalizeServerUrl(cliServerUrl);
    urlSource = "cli";
  } else if (envServerUrl !== undefined) {
    serverUrl = normalizeServerUrl(envServerUrl);
    urlSource = "env";
  } else if (stateServerUrl !== undefined) {
    serverUrl = normalizeServerUrl(stateServerUrl);
    urlSource = "service-file";
  } else {
    serverUrl = DEFAULT_SERVER_URL;
    urlSource = "default";
  }

  const envServerPassword = nonEmptyPassword(env["OPENCODE_SERVER_PASSWORD"]);
  const envPassword = nonEmptyPassword(env["OPENCODE_PASSWORD"]);
  const statePassword = nonEmptyPassword(stateServiceData?.["password"]);

  let password: string | undefined;
  let passwordSource: DaemonConnection["passwordSource"];
  if (envServerPassword !== undefined) {
    password = envServerPassword;
    passwordSource = "env";
  } else if (envPassword !== undefined) {
    password = envPassword;
    passwordSource = "env";
  } else if (statePassword !== undefined) {
    password = statePassword;
    passwordSource = "service-file";
  } else {
    const xdgConfigHome = nonEmptyTrimmed(env["XDG_CONFIG_HOME"]);
    const home = nonEmptyTrimmed(env["HOME"]);
    const configPath =
      xdgConfigHome !== undefined
        ? join(xdgConfigHome, "opencode", "service.json")
        : home !== undefined
          ? join(home, ".config", "opencode", "service.json")
          : undefined;
    if (configPath !== undefined) {
      const configData = readServiceJson(configPath, false);
      const configPassword = nonEmptyPassword(configData?.["password"]);
      if (configPassword !== undefined) {
        password = configPassword;
        passwordSource = "config-file";
      }
    }
  }

  return {
    serverUrl,
    urlSource,
    ...(password !== undefined ? { password } : {}),
    ...(passwordSource !== undefined ? { passwordSource } : {}),
    ...(serviceFilePath !== undefined ? { serviceFilePath } : {}),
  };
}

export function buildBasicAuthHeader(password: string): string {
  return `Basic ${Buffer.from(`opencode:${password}`, "utf8").toString("base64")}`;
}

export function summarizeZeroState(payload: unknown): string {
  let root: unknown = payload;
  if (isRecord(payload)) {
    if (isRecord(payload["output"])) {
      root = payload["output"];
    } else if (isRecord(payload["data"])) {
      root = payload["data"];
    }
  }
  if (!isRecord(root)) {
    return "unexpected non-object RPC response";
  }
  const policy = isRecord(root["policy"]) ? root["policy"] : undefined;
  const enabled = policy?.["enabled"];
  const hideBillable = policy?.["hideBillable"];
  const includePlanIncluded = policy?.["includePlanIncluded"];
  const priceCeiling = policy?.["priceCeiling"];
  const registryVersion = root["registryVersion"];
  const registrySource = root["registrySource"];
  const totalModels = root["totalModels"];
  const visibleModels = root["visibleModels"];
  const cooldowns = Array.isArray(root["activeCooldowns"]) ? root["activeCooldowns"].length : 0;

  return [
    `policy(enabled=${String(enabled)}, hideBillable=${String(hideBillable)}, includePlanIncluded=${String(includePlanIncluded)}, ceiling=${String(priceCeiling)})`,
    `registry=${String(registryVersion)}(${String(registrySource)})`,
    `models=${String(visibleModels)}/${String(totalModels)}`,
    `cooldowns=${cooldowns}`,
  ].join(" ");
}

function runStandaloneSmoke(): void {
  const opencodeBin = Bun.which("opencode");
  if (opencodeBin === null) {
    throw new Error("opencode binary not found on PATH; install OpenCode >= 2.5.1 first");
  }

  const versionProc = Bun.spawnSync([opencodeBin, "--version"], {
    cwd: ROOT,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (versionProc.exitCode !== 0) {
    const errText = versionProc.stderr.toString("utf8").trim();
    throw new Error(`opencode --version failed (${versionProc.exitCode}): ${errText}`);
  }
  const versionLine = versionProc.stdout.toString("utf8").trim();

  const tempDir = mkdtempSync(join(tmpdir(), "opencode-zero-live-smoke-"));
  try {
    const xdgConfig = join(tempDir, "xdg-config");
    const xdgData = join(tempDir, "xdg-data");
    const xdgCache = join(tempDir, "xdg-cache");
    const xdgState = join(tempDir, "xdg-state");
    for (const dir of [xdgConfig, xdgData, xdgCache, xdgState]) {
      mkdirSync(dir, { recursive: true });
    }

    const configPath = join(tempDir, "opencode.json");
    writeFileSync(
      configPath,
      `${JSON.stringify(
        {
          $schema: "https://opencode.ai/config.json",
          plugins: [ROOT],
        },
        null,
        2,
      )}\n`,
      "utf8",
    );

    const isolatedEnv: Record<string, string | undefined> = {
      ...process.env,
      OPENCODE_CONFIG: configPath,
      XDG_CONFIG_HOME: xdgConfig,
      XDG_DATA_HOME: xdgData,
      XDG_CACHE_HOME: xdgCache,
      XDG_STATE_HOME: xdgState,
    };

    const modelsProc = Bun.spawnSync([opencodeBin, "models", "--standalone"], {
      cwd: ROOT,
      env: isolatedEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (modelsProc.exitCode !== 0) {
      const errText = modelsProc.stderr.toString("utf8").trim();
      throw new Error(`opencode models --standalone failed (${modelsProc.exitCode}): ${errText}`);
    }

    const models = modelsProc.stdout
      .toString("utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    console.log(
      `[standalone] PASS (${versionLine}, isolated OPENCODE_CONFIG, ${models.length} visible models)`,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

async function fetchJson(url: string, init?: RequestInit): Promise<{ readonly status: number; readonly body: unknown }> {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await response.text();
  let parsed: unknown = text;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = text;
    }
  }
  return { status: response.status, body: parsed };
}

function extractPluginSummary(
  payload: unknown,
): { readonly count: number; readonly zeroStatus?: string } {
  if (!isRecord(payload) || !Array.isArray(payload["data"])) {
    return { count: 0 };
  }
  const items = payload["data"];
  let zeroStatus: string | undefined;
  for (const item of items) {
    if (!isRecord(item) || item["id"] !== "@agyis-labs/opencode-zero") {
      continue;
    }
    const state = item["state"];
    const nestedStatus = isRecord(state) ? nonEmptyTrimmed(state["status"]) : undefined;
    const directStatus = nonEmptyTrimmed(item["status"]);
    const stringState = nonEmptyTrimmed(state);
    zeroStatus = nestedStatus ?? directStatus ?? stringState ?? "present";
    break;
  }
  return zeroStatus !== undefined ? { count: items.length, zeroStatus } : { count: items.length };
}

async function runDaemonSmoke(connection: DaemonConnection): Promise<void> {
  const authHeaders: Record<string, string> =
    connection.password !== undefined
      ? { Authorization: buildBasicAuthHeader(connection.password) }
      : {};

  const pluginRes = await fetchJson(`${connection.serverUrl}/api/plugin`, {
    headers: authHeaders,
  });
  if (pluginRes.status === 401) {
    throw new Error(
      "GET /api/plugin returned HTTP 401 Unauthorized (check Basic auth credentials in service.json or OPENCODE_SERVER_PASSWORD)",
    );
  }
  if (pluginRes.status < 200 || pluginRes.status >= 300) {
    throw new Error(`GET /api/plugin returned HTTP ${pluginRes.status}`);
  }

  const stateRes = await fetchJson(`${connection.serverUrl}/api/rpc/opencode-zero/getState`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...authHeaders,
    },
    body: '{"input":{}}',
  });
  if (stateRes.status === 401) {
    throw new Error(
      "POST /api/rpc/opencode-zero/getState returned HTTP 401 Unauthorized (check Basic auth credentials in service.json or OPENCODE_SERVER_PASSWORD)",
    );
  }
  if (stateRes.status < 200 || stateRes.status >= 300) {
    throw new Error(`POST /api/rpc/opencode-zero/getState returned HTTP ${stateRes.status}`);
  }

  const pluginSummary = extractPluginSummary(pluginRes.body);
  const zeroSegment =
    pluginSummary.zeroStatus !== undefined ? `, zero=${pluginSummary.zeroStatus}` : "";
  const stateSummary = summarizeZeroState(stateRes.body);
  console.log(
    `[daemon] PASS (${connection.serverUrl}, plugins=${pluginSummary.count}${zeroSegment}, ${stateSummary})`,
  );
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    printUsage();
    return;
  }
  if (options.standalone) {
    runStandaloneSmoke();
  }
  if (options.daemon) {
    const connection = discoverDaemonConnection(options, process.env);
    await runDaemonSmoke(connection);
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[live-smoke] FAIL: ${message}`);
    process.exit(1);
  });
}
