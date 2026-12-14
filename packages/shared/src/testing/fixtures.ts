import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const fixturesDir = fileURLToPath(new URL("../../fixtures/", import.meta.url));

/** Absolute path of a file in packages/shared/fixtures. */
export function fixturePath(name: string): string {
  return `${fixturesDir}${name}`;
}

/** Parsed JSON fixture. Callers validate it with the matching schema, so it stays `unknown`. */
export function readFixture(name: string): unknown {
  return JSON.parse(readFileSync(fixturePath(name), "utf8")) as unknown;
}
