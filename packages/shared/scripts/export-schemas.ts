// Writes the agent-facing contracts as JSON Schema to agent/schemas/, so the Python agent
// validates against exactly the same rules as ingest. `--check` fails if the files are stale.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AGENT_SCHEMAS, toJsonSchemaText } from "../src/contracts/json-schema.js";

const outDir = fileURLToPath(new URL("../../../agent/schemas/", import.meta.url));
const check = process.argv.includes("--check");
const stale: string[] = [];

mkdirSync(outDir, { recursive: true });
for (const [name, schema] of Object.entries(AGENT_SCHEMAS)) {
  const file = `${outDir}${name}.schema.json`;
  const text = toJsonSchemaText(name, schema);
  const current = existsSync(file) ? readFileSync(file, "utf8").replace(/\r\n/g, "\n") : null;
  if (current === text) continue;
  if (check) stale.push(name);
  else writeFileSync(file, text);
}

if (stale.length > 0) {
  console.error(
    `agent/schemas is out of date (${stale.join(", ")}). Run: npm run schemas:export -w @blackbox/shared`,
  );
  process.exit(1);
}
console.log(
  check
    ? "agent/schemas is up to date."
    : `Wrote ${Object.keys(AGENT_SCHEMAS).length} schemas to agent/schemas/.`,
);
