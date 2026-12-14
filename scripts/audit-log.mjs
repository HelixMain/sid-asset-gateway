#!/usr/bin/env node
/**
 * Owner-only read of the gateway decision log (§13).
 *
 * The gateway is a library, so this is the listing: read the JSONL file and
 * print it. There is no write verb and no remote surface. Access is whatever
 * the filesystem grants the caller.
 *
 *   node scripts/audit-log.mjs /var/log/sid-asset/decisions.jsonl
 */
import { readFileSync } from "node:fs";

const [, , file] = process.argv;
if (!file) {
  process.stderr.write("usage: node scripts/audit-log.mjs <log.jsonl>\n");
  process.exit(2);
}

try {
  const entries = readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
  process.stdout.write(JSON.stringify({ count: entries.length, entries }, null, 2) + "\n");
} catch (error) {
  process.stderr.write(
    `audit-log: cannot read ${file}: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(2);
}
