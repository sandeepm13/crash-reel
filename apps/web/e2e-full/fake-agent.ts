// A stand-in for the real agent: enrolls with a token, streams batches, then reports a crash.
// It speaks the same v1 contract, so it exercises ingest, the queue, the worker and the api.
import { readFileSync } from "node:fs";

const INGEST = "http://localhost:4110/v1";
const oomFixture = JSON.parse(
  readFileSync(new URL("../../../packages/shared/fixtures/evidence-oom-kill.json", import.meta.url), "utf8"),
) as { crash: Record<string, unknown>; checks: unknown[] };

async function post(path: string, body: unknown, apiKey?: string): Promise<Response> {
  const res = await fetch(`${INGEST}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(apiKey ? { "x-api-key": apiKey } : {}) },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} failed: ${res.status} ${await res.text()}`);
  return res;
}

export async function enroll(token: string): Promise<{ serverId: string; apiKey: string }> {
  const res = await post("/enroll", {
    token,
    hostname: "e2e-web-01",
    os: { name: "Ubuntu", version: "24.04", kernel: "6.8.0-45-generic" },
    agentVersion: "0.1.0",
  });
  return (await res.json()) as { serverId: string; apiKey: string };
}

export async function sendDiscovery(serverId: string, apiKey: string): Promise<void> {
  await post(
    "/discovery",
    {
      serverId,
      sentAt: new Date().toISOString(),
      services: [{ name: "crashlab", unit: "crashlab.service", state: "running" }],
      containers: [],
      ports: [{ port: 5000, protocol: "tcp", process: "node" }],
      software: [{ name: "nginx", version: "1.24.0", logPaths: ["/var/log/nginx/access.log"] }],
    },
    apiKey,
  );
}

/** One batch of `seconds` worth of points ending now; memory climbs with `step`, like a leak. */
export async function sendBatch(serverId: string, apiKey: string, step: number, seconds = 5): Promise<void> {
  const now = Date.now();
  const metrics = [];
  for (let s = seconds; s > 0; s -= 5) {
    metrics.push({
      t: new Date(now - (s - 5) * 1000).toISOString(),
      cpu: 10 + (step % 7),
      memUsedPct: 30 + step * 1.5,
      swapUsedPct: 0,
      diskUsedPct: 48,
      load1: 0.4,
      netInKb: 20,
      netOutKb: 8,
    });
  }
  await post(
    "/ingest",
    {
      serverId,
      sentAt: new Date(now).toISOString(),
      metrics,
      processes: [
        {
          t: new Date(now).toISOString(),
          top: [{ name: "node", pid: 4121, cpu: 8, memMb: 400 + step * 30 }],
        },
      ],
      logs: [
        {
          t: new Date(now).toISOString(),
          source: "crashlab",
          level: "info",
          line: `heap used ${step} units`,
        },
      ],
    },
    apiKey,
  );
}

/** The same OOM kill the unit tests use, stamped with this server and the current time. */
export async function sendOomCrash(serverId: string, apiKey: string): Promise<void> {
  const at = new Date().toISOString();
  await post(
    "/evidence",
    { serverId, crash: { ...oomFixture.crash, at }, checks: oomFixture.checks, collectedAt: at },
    apiKey,
  );
}
