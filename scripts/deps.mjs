#!/usr/bin/env node
// Starts MongoDB and Redis as plain local processes for development (no containers).
// MongoDB: the real mongod binary, downloaded and cached by mongodb-memory-server.
// Redis: redis-server from PATH, or on Windows Memurai (Redis 7 compatible) in .tools/.
// Usage: node scripts/deps.mjs start|stop|status|install-redis
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(root, ".data");
const pidFile = path.join(dataDir, "pids.json");
const MONGO_VERSION = process.env.MONGOMS_VERSION ?? "7.0.14";
const MONGO_PORT = 27017;
const REDIS_PORT = 6379;
const isWindows = os.platform() === "win32";
const memuraiExe = path.join(root, ".tools", "memurai", "Memurai", "memurai.exe");
const MEMURAI_MSI = "https://dist.memurai.com/releases/Memurai-Developer/4.1.2/Memurai-Developer-v4.1.2.msi";

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.setTimeout(500);
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
    socket.once("timeout", () => (socket.destroy(), resolve(false)));
  });
}

async function waitForPort(port, name, timeoutMs = 30_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await isPortOpen(port)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${name} did not open port ${port} within ${timeoutMs / 1000}s. See .data/logs/.`);
}

function readPids() {
  return existsSync(pidFile) ? JSON.parse(readFileSync(pidFile, "utf8")) : {};
}

function startDetached(name, bin, args) {
  mkdirSync(path.join(dataDir, "logs"), { recursive: true });
  const log = openSync(path.join(dataDir, "logs", `${name}.log`), "a");
  const child = spawn(bin, args, { detached: true, stdio: ["ignore", log, log], windowsHide: true });
  child.unref();
  writeFileSync(pidFile, JSON.stringify({ ...readPids(), [name]: child.pid }, null, 2));
}

async function mongodPath() {
  if (process.env.MONGOD_BIN) return process.env.MONGOD_BIN;
  const { MongoBinary } = await import("mongodb-memory-server-core");
  return MongoBinary.getPath({ version: MONGO_VERSION });
}

function redisServerPath() {
  if (process.env.REDIS_SERVER_BIN) return process.env.REDIS_SERVER_BIN;
  if (isWindows) {
    if (!existsSync(memuraiExe)) {
      throw new Error("Redis is not installed. Run: node scripts/deps.mjs install-redis");
    }
    return memuraiExe;
  }
  return "redis-server";
}

function installRedis() {
  if (!isWindows) {
    console.log(
      "Install Redis 7 with your package manager, e.g. `sudo apt install redis-server` or `brew install redis`.",
    );
    return;
  }
  if (existsSync(memuraiExe)) return console.log("Memurai already present in .tools/memurai.");
  const msi = path.join(os.tmpdir(), "memurai-dev.msi");
  console.log("Downloading Memurai Developer (Windows-native Redis 7 API)...");
  execFileSync(
    "powershell",
    ["-NoProfile", "-Command", `Invoke-WebRequest '${MEMURAI_MSI}' -OutFile '${msi}'`],
    { stdio: "inherit" },
  );
  // Administrative install only unpacks files: no admin rights, no Windows service.
  execFileSync("msiexec", ["/a", msi, "/qn", `TARGETDIR=${path.join(root, ".tools", "memurai")}`], {
    stdio: "inherit",
  });
  rmSync(path.join(root, ".tools", "memurai", "memurai-dev.msi"), { force: true });
  console.log(existsSync(memuraiExe) ? "Memurai installed." : "Memurai install failed.");
}

async function start() {
  mkdirSync(path.join(dataDir, "mongo"), { recursive: true });
  if (await isPortOpen(MONGO_PORT)) {
    console.log(`MongoDB: something already listens on ${MONGO_PORT}, using it.`);
  } else {
    const bin = await mongodPath();
    startDetached("mongo", bin, [
      "--port",
      String(MONGO_PORT),
      "--bind_ip",
      "127.0.0.1",
      "--dbpath",
      path.join(dataDir, "mongo"),
    ]);
    await waitForPort(MONGO_PORT, "MongoDB");
    console.log(`MongoDB ${MONGO_VERSION} started on ${MONGO_PORT}.`);
  }
  if (await isPortOpen(REDIS_PORT)) {
    console.log(`Redis: something already listens on ${REDIS_PORT}, using it.`);
  } else {
    // No persistence: dev queues and caches are disposable.
    startDetached("redis", redisServerPath(), [
      "--port",
      String(REDIS_PORT),
      "--bind",
      "127.0.0.1",
      "--save",
      "",
      "--appendonly",
      "no",
    ]);
    await waitForPort(REDIS_PORT, "Redis");
    console.log(`Redis started on ${REDIS_PORT}.`);
  }
}

function stop() {
  const pids = readPids();
  for (const [name, pid] of Object.entries(pids)) {
    try {
      process.kill(pid);
      console.log(`Stopped ${name} (pid ${pid}).`);
    } catch {
      console.log(`${name} (pid ${pid}) was not running.`);
    }
  }
  rmSync(pidFile, { force: true });
}

async function status() {
  console.log(`MongoDB :${MONGO_PORT} ${(await isPortOpen(MONGO_PORT)) ? "up" : "down"}`);
  console.log(`Redis   :${REDIS_PORT} ${(await isPortOpen(REDIS_PORT)) ? "up" : "down"}`);
}

const commands = { start, stop, status, "install-redis": installRedis };
const command = commands[process.argv[2] ?? "start"];
if (!command) {
  console.error("Usage: node scripts/deps.mjs start|stop|status|install-redis");
  process.exit(1);
}
try {
  await command();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
