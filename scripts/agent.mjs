#!/usr/bin/env node
// Runs Python tooling for agent/ from npm scripts, on Windows and Linux alike.
// Usage: node scripts/agent.mjs setup|lint|lint-files <files...>|format|test
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const agentDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "agent");
const isWindows = os.platform() === "win32";
const venvPython = path.join(agentDir, ".venv", isWindows ? "Scripts/python.exe" : "bin/python");

function findSystemPython() {
  // The agent targets Python 3.10+; prefer an explicit override, then common launchers.
  const candidates = process.env.AGENT_PYTHON
    ? [[process.env.AGENT_PYTHON]]
    : isWindows
      ? [["py", "-3.12"], ["py", "-3"], ["python"]]
      : [["python3"], ["python"]];
  for (const [bin, ...args] of candidates) {
    const probe = spawnSync(bin, [...args, "-c", "import sys; assert sys.version_info >= (3, 10)"]);
    if (probe.status === 0) return [bin, ...args];
  }
  throw new Error("Python 3.10+ not found. Install it or set AGENT_PYTHON.");
}

function run(args) {
  const result = spawnSync(venvPython, args, { cwd: agentDir, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function setup() {
  if (!existsSync(venvPython)) {
    const [bin, ...args] = findSystemPython();
    execFileSync(bin, [...args, "-m", "venv", ".venv"], { cwd: agentDir, stdio: "inherit" });
  }
  run(["-m", "pip", "install", "--quiet", "--upgrade", "pip"]);
  run(["-m", "pip", "install", "--quiet", "-e", ".[dev]"]);
}

function ensureVenv() {
  if (!existsSync(venvPython)) setup();
}

const [command, ...rest] = process.argv.slice(2);
try {
  switch (command) {
    case "setup":
      setup();
      break;
    case "lint":
      ensureVenv();
      run(["-m", "ruff", "check", "."]);
      run(["-m", "ruff", "format", "--check", "."]);
      break;
    case "lint-files":
      ensureVenv();
      run(["-m", "ruff", "check", "--fix", ...rest]);
      run(["-m", "ruff", "format", ...rest]);
      break;
    case "format":
      ensureVenv();
      run(["-m", "ruff", "format", "."]);
      break;
    case "test":
      ensureVenv();
      run(["-m", "pytest", "-q"]);
      break;
    default:
      console.error("Usage: node scripts/agent.mjs setup|lint|lint-files|format|test");
      process.exit(1);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
