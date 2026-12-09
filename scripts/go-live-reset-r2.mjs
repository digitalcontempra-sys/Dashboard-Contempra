// Go-live reset, R2 part: deletes the docket PDFs (dockets/<WO>.pdf) and photo thumbnails
// (photo-thumbs/<id>.jpg) of the test data from the bucket contempra-dockets.
// Wrangler cannot list a bucket, so the keys come from D1 (scripts/go-live-r2-keys.sql):
// collect them BEFORE scripts/go-live-reset.sql empties those tables, delete them after.
//
//   node scripts/go-live-reset-r2.mjs collect <keys.json> [--local]
//   node scripts/go-live-reset-r2.mjs delete  <keys.json> [--local]
//
// Deleting a key that does not exist is not an error, so `delete` can be run again.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DB = "dashboard-contempra";
const BUCKET = "contempra-dockets";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [mode, file] = process.argv.slice(2);
const where = process.argv.includes("--local") ? "--local" : "--remote";

if (!["collect", "delete"].includes(mode) || !file) {
  console.error("Usage: node scripts/go-live-reset-r2.mjs collect|delete <keys.json> [--local]");
  process.exit(2);
}

// Slow connections: Node gives up on each connection attempt after 250 ms (see scripts/publish.ps1).
const env = { ...process.env, NODE_OPTIONS: "--dns-result-order=ipv4first --network-family-autoselection-attempt-timeout=3000" };

/** Runs wrangler without a shell (cmd.exe would read `||` in the SQL). Retries network failures. */
function wrangler(args) {
  const bin = join(root, "node_modules", "wrangler", "bin", "wrangler.js");
  let last;
  for (let attempt = 1; attempt <= 3; attempt++) {
    last = spawnSync(process.execPath, [bin, ...args], { cwd: root, env, encoding: "utf8" });
    if (last.status === 0) return last.stdout;
  }
  throw new Error(`wrangler ${args.slice(0, 3).join(" ")} failed:\n${last.stdout}\n${last.stderr}`);
}

if (mode === "collect") {
  const sql = readFileSync(join(root, "scripts", "go-live-r2-keys.sql"), "utf8")
    .split("\n")
    .filter((l) => !l.startsWith("--"))
    .join(" ")
    .trim();
  const out = wrangler(["d1", "execute", DB, where, "--json", "--command", sql]);
  const keys = JSON.parse(out.slice(out.indexOf("[")))[0].results.map((r) => r.key);
  writeFileSync(file, JSON.stringify(keys, null, 2));
  console.log(`${keys.length} keys saved to ${file}`);
} else {
  const keys = JSON.parse(readFileSync(file, "utf8"));
  let n = 0;
  for (const key of keys) {
    if (!/^(dockets\/[^/]+\.pdf|photo-thumbs\/\d+\.jpg)$/.test(key)) throw new Error(`Refusing unexpected key: ${key}`);
    wrangler(["r2", "object", "delete", `${BUCKET}/${key}`, where]);
    console.log(`${++n}/${keys.length} deleted ${key}`);
  }
  console.log(`Done: ${n} objects deleted from ${BUCKET} (${where.slice(2)}).`);
}
