import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";

type Layer = "shared" | "rpc" | "server" | "gui" | "tui";

interface Violation {
  readonly file: string;
  readonly rule: string;
  readonly message: string;
}

const MAX_LOC = 800;
const ROOT = process.argv[2] ? resolve(process.argv[2]) : resolve(import.meta.dir, "..");
const SRC_DIR = join(ROOT, "src");

const ALLOWED_LAYERS: Record<Layer, ReadonlySet<Layer>> = {
  shared: new Set<Layer>(["shared"]),
  rpc: new Set<Layer>(["shared", "rpc"]),
  server: new Set<Layer>(["shared", "rpc", "server"]),
  gui: new Set<Layer>(["shared", "rpc", "gui"]),
  tui: new Set<Layer>(["shared", "rpc", "tui"]),
};

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);
const RESOLVE_CANDIDATES = ["", ".ts", ".tsx", ".mts", ".cts", "/index.ts", "/index.tsx"];

const FORBIDDEN_PATTERNS: ReadonlyArray<{
  readonly rule: string;
  readonly regex: RegExp;
  readonly message: string;
}> = [
  {
    rule: "no-explicit-any",
    regex: /:\s*a[n]y\b/,
    message: "Forbidden explicit 'any' type annotation",
  },
  {
    rule: "no-as-any",
    regex: /\bas\s+a[n]y\b/,
    message: "Forbidden 'as any' type assertion",
  },
  {
    rule: "no-ts-ignore",
    regex: /@ts-ign[o]re\b/,
    message: "Forbidden '@ts-ignore' directive",
  },
  {
    rule: "no-empty-catch",
    regex: /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/,
    message: "Forbidden empty catch block",
  },
];

const UNBOUNDED_CACHE_PATTERNS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly guardPattern: RegExp;
  readonly label: string;
}> = [
  {
    pattern: /\bnew\s+(?:Map|Set)\s*(?:<[^>]*>)?\s*\(/,
    guardPattern: /(?:MAX_|LIMIT|CAPACITY|BOUND|evict|prune|slice|delete\(|clear\(|ttl|TTL|LRU|lru|size\s*[><=])/,
    label: "module-level Map/Set without visible capacity/eviction bound",
  },
];

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return results;
    }
    throw err;
  }

  for (const entry of entries) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (st.isFile() && SOURCE_EXTENSIONS.has(extname(entry))) {
      results.push(full);
    }
  }
  return results.sort();
}

function getLayer(absPath: string): Layer | null {
  const rel = relative(SRC_DIR, absPath).replace(/\\/g, "/");
  const top = rel.split("/")[0];
  if (top === "shared" || top === "rpc" || top === "server" || top === "gui" || top === "tui") {
    return top;
  }
  return null;
}

function extractImports(content: string): string[] {
  const specifiers: string[] = [];
  const staticImportRe =
    /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  for (const match of content.matchAll(staticImportRe)) {
    const spec = match[1];
    if (spec !== undefined) {
      specifiers.push(spec);
    }
  }
  const dynamicImportRe = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const match of content.matchAll(dynamicImportRe)) {
    const spec = match[1];
    if (spec !== undefined) {
      specifiers.push(spec);
    }
  }
  return specifiers;
}

function resolveRelativeImport(fromFile: string, spec: string): string | null {
  if (!spec.startsWith(".")) {
    return null;
  }
  const base = resolve(dirname(fromFile), spec);
  for (const suffix of RESOLVE_CANDIDATES) {
    const candidate = base + suffix;
    try {
      if (statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      continue;
    }
  }
  return null;
}

function stripCommentsAndStringsForPatternScan(source: string): string {
  // Replace block comments, line comments, and single/double/template string contents with spaces
  // while preserving newlines so line numbers remain accurate.
  return source.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g,
    (match) => {
      if (match.startsWith("//") || match.startsWith("/*")) {
        // Keep @ts-ignore comments intact so the rule detects them
        if (/@ts-ign[o]re\b/.test(match)) {
          return match;
        }
        return match.replace(/[^\n]/g, " ");
      }
      return match.replace(/[^\n]/g, " ");
    },
  );
}

function checkCycles(graph: ReadonlyMap<string, ReadonlyArray<string>>): string[][] {
  const visited = new Set<string>();
  const inStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  function dfs(node: string): void {
    visited.add(node);
    inStack.add(node);
    stack.push(node);

    const neighbors = graph.get(node) ?? [];
    for (const next of neighbors) {
      if (!visited.has(next)) {
        dfs(next);
      } else if (inStack.has(next)) {
        const startIdx = stack.indexOf(next);
        if (startIdx >= 0) {
          cycles.push([...stack.slice(startIdx), next]);
        }
      }
    }

    stack.pop();
    inStack.delete(node);
  }

  for (const node of graph.keys()) {
    if (!visited.has(node)) {
      dfs(node);
    }
  }
  return cycles;
}

function checkBoundedCaches(file: string, relFile: string, content: string): Violation[] {
  const violations: Violation[] = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    // Only inspect module-level declarations (column 0 const/let/var)
    if (!/^(?:export\s+)?(?:const|let|var)\s+/.test(line)) {
      continue;
    }
    for (const check of UNBOUNDED_CACHE_PATTERNS) {
      if (check.pattern.test(line)) {
        // Require either a bounding/eviction mechanism in the file or a readonly constant lookup table
        const isConstLookup = /new\s+(?:Map|Set)\s*(?:<[^>]*>)?\s*\(\s*\[/.test(line);
        if (!isConstLookup && !check.guardPattern.test(content)) {
          violations.push({
            file: relFile,
            rule: "bounded-cache",
            message: `Line ${i + 1}: ${check.label}`,
          });
        }
      }
    }
  }
  return violations;
}

function run(): number {
  const files = collectSourceFiles(SRC_DIR);
  const violations: Violation[] = [];
  const graph = new Map<string, string[]>();

  for (const file of files) {
    const relFile = relative(ROOT, file).replace(/\\/g, "/");
    const content = readFileSync(file, "utf8");
    const lineCount = content.split("\n").length;

    if (lineCount > MAX_LOC) {
      violations.push({
        file: relFile,
        rule: "max-loc",
        message: `File has ${lineCount} lines (limit: ${MAX_LOC})`,
      });
    }

    const scanned = stripCommentsAndStringsForPatternScan(content);
    for (const rule of FORBIDDEN_PATTERNS) {
      if (rule.regex.test(scanned)) {
        violations.push({
          file: relFile,
          rule: rule.rule,
          message: rule.message,
        });
      }
    }

    violations.push(...checkBoundedCaches(file, relFile, content));

    const fromLayer = getLayer(file);
    const imports = extractImports(content);
    const resolvedTargets: string[] = [];

    for (const spec of imports) {
      if (fromLayer === "shared" && spec.startsWith("@opencode/plugin")) {
        violations.push({
          file: relFile,
          rule: "shared-purity",
          message: `src/shared must not import '${spec}'`,
        });
      }

      const target = resolveRelativeImport(file, spec);
      if (target !== null) {
        resolvedTargets.push(target);
        const toLayer = getLayer(target);
        if (fromLayer !== null && toLayer !== null) {
          const allowed = ALLOWED_LAYERS[fromLayer];
          if (!allowed.has(toLayer)) {
            violations.push({
              file: relFile,
              rule: "layer-boundary",
              message: `Layer '${fromLayer}' cannot import from '${toLayer}' (${spec})`,
            });
          }
        }
      }
    }

    graph.set(file, resolvedTargets);
  }

  const cycles = checkCycles(graph);
  for (const cycle of cycles) {
    const formatted = cycle.map((p) => relative(ROOT, p).replace(/\\/g, "/")).join(" -> ");
    violations.push({
      file: relative(ROOT, cycle[0] ?? SRC_DIR).replace(/\\/g, "/"),
      rule: "acyclic-dag",
      message: `Import cycle detected: ${formatted}`,
    });
  }

  if (violations.length > 0) {
    console.error(`Fitness check FAILED with ${violations.length} violation(s):`);
    for (const v of violations) {
      console.error(`  [${v.rule}] ${v.file}: ${v.message}`);
    }
    return 1;
  }

  console.log(`Fitness check PASSED (${files.length} source files checked, acyclic DAG verified).`);
  return 0;
}

process.exit(run());
