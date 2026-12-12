import { readdirSync, readFileSync, rmSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = resolve(__dirname, "..");
const MIGRATIONS_DIR = join(BACKEND_DIR, "migrations");
const LOCAL_D1_DIR = join(BACKEND_DIR, ".wrangler", "state", "v3", "d1");
const WRANGLER_BIN = join(BACKEND_DIR, "node_modules", "wrangler", "bin", "wrangler.js");
const RESET = process.argv.includes("--reset");

function runWrangler(args) {
  return execFileSync(
    process.execPath,
    [WRANGLER_BIN, "d1", "execute", "split-db", "--local", ...args],
    {
      cwd: BACKEND_DIR,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
}

function queryLocalJson(sql) {
  const out = runWrangler(["--json", "--command", sql]);
  const parsed = JSON.parse(out);
  return parsed?.[0]?.results ?? [];
}

function execLocalCommand(sql) {
  runWrangler(["--command", sql]);
}

function execLocalFile(filePath) {
  runWrangler(["--file", filePath]);
}

function tableExists(tableName) {
  const rows = queryLocalJson(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='${tableName.replace(/'/g, "''")}';`,
  );
  return rows.length > 0;
}

function columnExists(tableName, columnName) {
  if (!tableExists(tableName)) return false;
  const rows = queryLocalJson(`PRAGMA table_info(${tableName});`);
  return rows.some((r) => r.name === columnName);
}

/**
 * Detects whether a migration's schema effects are already present on a legacy
 * local D1 database that was initialized before `_applied_migrations` tracking.
 */
function isAlreadyPresentInSchema(sqlText) {
  const alterMatches = [
    ...sqlText.matchAll(
      /ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)/gi,
    ),
  ];
  const createMatches = [
    ...sqlText.matchAll(
      /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)/gi,
    ),
  ];

  if (alterMatches.length === 0 && createMatches.length === 0) {
    return false;
  }

  for (const [, tbl, col] of alterMatches) {
    if (!columnExists(tbl, col)) return false;
  }
  for (const [, tbl] of createMatches) {
    if (!tableExists(tbl)) return false;
  }
  return true;
}

if (RESET && existsSync(LOCAL_D1_DIR)) {
  console.log("[db:local] Resetting local D1 state...");
  rmSync(LOCAL_D1_DIR, { recursive: true, force: true });
}

execLocalCommand(
  "CREATE TABLE IF NOT EXISTS _applied_migrations (filename TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);",
);

const appliedRows = queryLocalJson(
  "SELECT filename FROM _applied_migrations ORDER BY filename;",
);
const applied = new Set(appliedRows.map((r) => r.filename));

const files = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort();

let newlyApplied = 0;
let bootstrapped = 0;

for (const file of files) {
  if (applied.has(file)) {
    continue;
  }

  const fullPath = join(MIGRATIONS_DIR, file);
  const sql = readFileSync(fullPath, "utf8");
  const ts = Math.floor(Date.now() / 1000);

  if (applied.size === 0 && isAlreadyPresentInSchema(sql)) {
    execLocalCommand(
      `INSERT OR IGNORE INTO _applied_migrations (filename, applied_at) VALUES ('${file.replace(/'/g, "''")}', ${ts});`,
    );
    console.log(`[db:local] Marked pre-existing migration as applied: ${file}`);
    bootstrapped++;
    continue;
  }

  console.log(`[db:local] Applying ${file}...`);
  execLocalFile(fullPath);
  execLocalCommand(
    `INSERT INTO _applied_migrations (filename, applied_at) VALUES ('${file.replace(/'/g, "''")}', ${ts});`,
  );
  newlyApplied++;
}

console.log(
  `[db:local] Done. Total migrations: ${files.length} (applied: ${newlyApplied}, pre-existing recorded: ${bootstrapped}, skipped: ${applied.size}).`,
);
