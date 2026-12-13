import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

interface CliOptions {
  readonly standalone: boolean;
  readonly daemon: boolean;
  readonly serverUrl: string;
  readonly help: boolean;
}

const ROOT = resolve(import.meta.dir, "..");
const DEFAULT_SERVER_URL = "http://127.0.0.1:4096";
const REQUEST_TIMEOUT_MS = 5_000;

function printUsage(): void {
  console.log(
    [
      "Usage: bun run live-smoke [--standalone] [--daemon] [--server <url>]",
      "",
      "Options:",
      "  --standalone    Run isolated OpenCode v2.5.1 CLI smoke check with temp OPENCODE_CONFIG (default)",
      "  --daemon        Query a running OpenCode server (/api/plugin and /api/rpc/opencode-zero/getState)",
      "  --server <url>  OpenCode server base URL for --daemon (default: OPENCODE_SERVER_URL or http://127.0.0.1:4096)",
      "  --help, -h      Show this help message",
    ].join("\n"),
  );
}

export function parseCliArgs(argv: readonly string[]): CliOptions {
  let standalone = false;
  let daemon = false;
  let help = false;
  let serverUrl = process.env["OPENCODE_SERVER_URL"] ?? DEFAULT_SERVER_URL;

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
      if (next === undefined || next.startsWith("-")) {
        throw new Error("Missing URL after --server");
      }
      serverUrl = next;
      i += 1;
    } else if (arg?.startsWith("--server=")) {
      serverUrl = arg.slice("--server=".length);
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
    serverUrl: serverUrl.replace(/\/+$/, ""),
    help,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function summarizeZeroState(payload: unknown): string {
  const root = isRecord(payload) && isRecord(payload["data"]) ? payload["data"] : payload;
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

async function runDaemonSmoke(serverUrl: string): Promise<void> {
  const pluginRes = await fetchJson(`${serverUrl}/api/plugin`);
  if (pluginRes.status < 200 || pluginRes.status >= 300) {
    throw new Error(`GET /api/plugin returned HTTP ${pluginRes.status}`);
  }

  let stateRes = await fetchJson(`${serverUrl}/api/rpc/opencode-zero/getState`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  if (stateRes.status === 405) {
    stateRes = await fetchJson(`${serverUrl}/api/rpc/opencode-zero/getState`);
  }
  if (stateRes.status < 200 || stateRes.status >= 300) {
    throw new Error(`/api/rpc/opencode-zero/getState returned HTTP ${stateRes.status}`);
  }

  const pluginData = isRecord(pluginRes.body) && Array.isArray(pluginRes.body["data"])
    ? pluginRes.body["data"].length
    : 0;
  const stateSummary = summarizeZeroState(stateRes.body);
  console.log(`[daemon] PASS (${serverUrl}, plugins=${pluginData}, ${stateSummary})`);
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
    await runDaemonSmoke(options.serverUrl);
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[live-smoke] FAIL: ${message}`);
    process.exit(1);
  });
}
