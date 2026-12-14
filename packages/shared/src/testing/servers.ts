import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      srv.close(() =>
        typeof address === "object" && address ? resolve(address.port) : reject(new Error("no port")),
      );
    });
  });
}

function redisBinary(): string {
  if (process.env.REDIS_SERVER_BIN) return process.env.REDIS_SERVER_BIN;
  const memurai = path.join(repoRoot, ".tools", "memurai", "Memurai", "memurai.exe");
  if (os.platform() === "win32" && existsSync(memurai)) return memurai;
  return "redis-server";
}

async function waitForPort(port: number, timeoutMs = 20_000): Promise<void> {
  const { connect } = await import("node:net");
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const open = await new Promise<boolean>((resolve) => {
      const socket = connect({ port, host: "127.0.0.1" });
      socket.once("connect", () => (socket.destroy(), resolve(true)));
      socket.once("error", () => resolve(false));
    });
    if (open) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`test Redis did not start on port ${port}`);
}

export interface TestServers {
  mongoUri: string;
  redisUrl: string;
  stop: () => Promise<void>;
}

/**
 * Starts a throwaway mongod (mongodb-memory-server) and Redis on free ports, so `npm test`
 * needs nothing running beforehand and never touches development data.
 */
export async function startTestServers(): Promise<TestServers> {
  const { MongoMemoryServer } = await import("mongodb-memory-server-core");
  const mongo = await MongoMemoryServer.create({
    binary: { version: process.env.MONGOMS_VERSION ?? "7.0.14" },
  });
  const redisPort = await freePort();
  const redis: ChildProcess = spawn(
    redisBinary(),
    ["--port", String(redisPort), "--bind", "127.0.0.1", "--save", "", "--appendonly", "no"],
    { stdio: "ignore", windowsHide: true },
  );
  await waitForPort(redisPort);
  return {
    mongoUri: mongo.getUri(),
    redisUrl: `redis://127.0.0.1:${redisPort}`,
    stop: async () => {
      redis.kill();
      await mongo.stop();
    },
  };
}
