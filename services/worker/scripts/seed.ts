// npm run seed : fills a LOCAL database with a demo user, two servers, 24 h of metrics and logs,
// and three incidents with reports. Safe to run again: it rebuilds only the demo user's data.
// Login: demo@blackbox.local / demo-password-1
import { createHash, randomBytes } from "node:crypto";
import { COLLECTIONS, LOG_SEVERITY } from "@blackbox/shared/server";
import type {
  AlertChannelDoc,
  EvidenceDoc,
  IncidentDoc,
  LogDoc,
  MetricDoc,
  ProcessDoc,
  ReportDoc,
  ServerDoc,
  UserDoc,
} from "@blackbox/shared/server";
import type { v1 } from "@blackbox/shared";
import bcrypt from "bcryptjs";
import { MongoClient, ObjectId } from "mongodb";
import { setupDatabase } from "../src/db/setup.js";

const DEMO_EMAIL = "demo@blackbox.local";
const DEMO_PASSWORD = "demo-password-1";
const STEP_MS = 60_000; // one point a minute keeps the seed fast; the live agent sends every 5 s
const HOURS = 24;

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to seed: NODE_ENV is production. The seed is for local development only.");
  process.exit(1);
}
const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error("MONGODB_URI is required but not set");
  process.exit(1);
}

/** Small deterministic generator, so a re-run produces the same charts. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    return s / 2 ** 32;
  };
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round1 = (n: number): number => Math.round(n * 10) / 10;

interface Profile {
  name: string;
  hostname: string;
  seed: number;
  /** Daily rhythm: busiest around this UTC hour. */
  peakHour: number;
  baseCpu: number;
  baseMem: number;
  disk: (hoursAgo: number) => number;
  /** Optional override, used to shape the incidents. */
  mem?: (hoursAgo: number, base: number) => number;
}

function metricsFor(serverId: ObjectId, now: number, p: Profile): MetricDoc[] {
  const rand = rng(p.seed);
  const out: MetricDoc[] = [];
  for (let ms = HOURS * 3_600_000; ms >= 0; ms -= STEP_MS) {
    const t = new Date(now - ms);
    const hour = t.getUTCHours() + t.getUTCMinutes() / 60;
    const rhythm = (Math.cos(((hour - p.peakHour) / 24) * 2 * Math.PI) + 1) / 2; // 0..1
    const hoursAgo = ms / 3_600_000;
    const cpu = clamp(p.baseCpu + rhythm * 22 + (rand() - 0.5) * 8, 1, 100);
    const baseMem = p.baseMem + rhythm * 6 + (rand() - 0.5) * 1.5;
    const mem = clamp(p.mem ? p.mem(hoursAgo, baseMem) : baseMem, 1, 100);
    out.push({
      t,
      meta: { serverId },
      cpu: round1(cpu),
      memUsedPct: round1(mem),
      swapUsedPct: 0,
      diskUsedPct: round1(p.disk(hoursAgo)),
      load1: round1((cpu / 100) * 2 + rand() * 0.2),
      netInKb: round1(40 + rhythm * 300 + rand() * 40),
      netOutKb: round1(80 + rhythm * 600 + rand() * 80),
    });
  }
  return out;
}

function processesFor(serverId: ObjectId, metrics: MetricDoc[], names: string[]): ProcessDoc[] {
  // Every 5th point is enough for the replay's process list.
  return metrics
    .filter((_, i) => i % 5 === 0)
    .map((m) => ({
      t: m.t,
      meta: { serverId },
      top: names.map((name, i) => ({
        name,
        pid: 800 + i * 311,
        cpu: round1((m.cpu / (i + 1.5)) * 0.8),
        memMb: Math.round((m.memUsedPct * 20) / (i + 1)),
      })),
    }));
}

const NGINX = (r: () => number): string =>
  `203.0.113.${Math.floor(r() * 200) + 1} - - "GET ${["/", "/pricing", "/api/items", "/login", "/static/app.js"][Math.floor(r() * 5)]} HTTP/1.1" ${r() < 0.96 ? 200 : 404} ${Math.floor(r() * 9000) + 300}`;

function logsFor(serverId: ObjectId, now: number, seed: number, withCrashlab: boolean): LogDoc[] {
  const r = rng(seed);
  const rows: Omit<LogDoc, "_id" | "sev">[] = [];
  const add = (t: number, source: string, level: v1.LogLevel, line: string): void => {
    rows.push({ t: new Date(t), serverId, source, level, line });
  };
  for (let ms = HOURS * 3_600_000; ms >= 0; ms -= 5 * 60_000) {
    const t = now - ms;
    add(t, "nginx", "info", NGINX(r));
    add(t + 30_000, "nginx", r() < 0.1 ? "warn" : "info", NGINX(r));
    if (r() < 0.12) {
      add(
        t + 45_000,
        "sshd",
        "warn",
        `Failed password for invalid user admin from 198.51.100.${Math.floor(r() * 200) + 1} port ${40_000 + Math.floor(r() * 20_000)} ssh2`,
      );
    }
    if (withCrashlab) {
      add(
        t + 10_000,
        "crashlab",
        "info",
        JSON.stringify({ level: "info", msg: "request handled", path: "/" }),
      );
    }
  }
  add(now - 22 * 3_600_000, "sshd", "info", "Accepted publickey for deploy from 192.0.2.10 port 51022 ssh2");
  return rows.map((row) => ({ _id: new ObjectId(), ...row, sev: LOG_SEVERITY[row.level] }));
}

function check(
  id: v1.CheckResult["id"],
  ok: boolean,
  facts: v1.CheckResult["facts"],
  raw: string,
): v1.CheckResult {
  return { id, ok, durationMs: 40, facts, raw };
}

const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

const client = await new MongoClient(uri).connect();
try {
  const db = client.db();
  await setupDatabase(db);
  const now = Date.now();

  // 1. Remove the previous demo data, so a re-run never duplicates anything.
  const users = db.collection<UserDoc>(COLLECTIONS.users);
  const previous = await users.findOne({ email: DEMO_EMAIL });
  if (previous) {
    const oldServers = await db
      .collection<ServerDoc>(COLLECTIONS.servers)
      .find({ userId: previous._id })
      .toArray();
    const serverIds = oldServers.map((s) => s._id);
    const oldIncidents = await db
      .collection<IncidentDoc>(COLLECTIONS.incidents)
      .find({ serverId: { $in: serverIds } })
      .toArray();
    const incidentIds = oldIncidents.map((i) => i._id);
    await db.collection(COLLECTIONS.metrics).deleteMany({ "meta.serverId": { $in: serverIds } });
    await db.collection(COLLECTIONS.processes).deleteMany({ "meta.serverId": { $in: serverIds } });
    await db.collection(COLLECTIONS.logs).deleteMany({ serverId: { $in: serverIds } });
    await db.collection(COLLECTIONS.evidence).deleteMany({ incidentId: { $in: incidentIds } });
    await db.collection(COLLECTIONS.reports).deleteMany({ incidentId: { $in: incidentIds } });
    await db.collection(COLLECTIONS.incidents).deleteMany({ serverId: { $in: serverIds } });
    await db.collection(COLLECTIONS.alertChannels).deleteMany({ userId: previous._id });
    await db.collection(COLLECTIONS.servers).deleteMany({ userId: previous._id });
    await users.deleteOne({ _id: previous._id });
  }

  // 2. User and servers.
  const userId = new ObjectId();
  await users.insertOne({
    _id: userId,
    email: DEMO_EMAIL,
    passwordHash: await bcrypt.hash(DEMO_PASSWORD, 10),
    createdAt: new Date(now - 3 * 86_400_000),
  });

  const discovered = (at: Date): NonNullable<ServerDoc["discovered"]> => ({
    at,
    services: [
      { name: "nginx", unit: "nginx.service", state: "running" },
      { name: "crashlab", unit: "crashlab.service", state: "running" },
      { name: "ssh", unit: "ssh.service", state: "running" },
    ],
    containers: [],
    ports: [
      { port: 80, protocol: "tcp", process: "nginx" },
      { port: 22, protocol: "tcp", process: "sshd" },
      { port: 5000, protocol: "tcp", process: "node" },
    ],
    software: [{ name: "nginx", version: "1.24.0", logPaths: ["/var/log/nginx/access.log"] }],
  });

  const base = {
    userId,
    status: "online" as const,
    os: { name: "Ubuntu", version: "22.04", kernel: "5.15.0-97-generic" },
    agentVersion: "0.1.0",
    lastSeenAt: new Date(now),
    createdAt: new Date(now - 2 * 86_400_000),
  };
  const web = {
    _id: new ObjectId(),
    ...base,
    name: "web-01",
    hostname: "web-01",
    keyHash: sha256(randomBytes(16).toString("hex")),
    discovered: discovered(new Date(now)),
  } as ServerDoc;
  const db01 = {
    _id: new ObjectId(),
    ...base,
    name: "api-01",
    hostname: "api-01",
    keyHash: sha256(randomBytes(16).toString("hex")),
    discovered: discovered(new Date(now)),
  } as ServerDoc;
  await db.collection<ServerDoc>(COLLECTIONS.servers).insertMany([web, db01]);

  // 3. Metrics. web-01's memory climbs for 40 min before the OOM kill ~3 h ago.
  const oomAt = now - 3 * 3_600_000;
  const webMetrics = metricsFor(web._id, now, {
    name: "web-01",
    hostname: "web-01",
    seed: 11,
    peakHour: 14,
    baseCpu: 12,
    baseMem: 38,
    disk: (h) => 48 + (24 - h) * 0.05,
    mem: (h, b) => {
      const sinceStart = (oomAt - (now - h * 3_600_000)) / 60_000; // minutes until the kill
      return sinceStart < 40 && sinceStart > 0 ? b + (40 - sinceStart) * 1.3 : b;
    },
  });
  // api-01's disk fills up over the day and the service dies ~90 min ago.
  const diskAt = now - 90 * 60_000;
  const apiMetrics = metricsFor(db01._id, now, {
    name: "api-01",
    hostname: "api-01",
    seed: 29,
    peakHour: 11,
    baseCpu: 9,
    baseMem: 44,
    disk: (h) => (now - h * 3_600_000 >= diskAt ? 60 + (24 - h) * 1.6 : 99.4),
  });
  await db.collection(COLLECTIONS.metrics).insertMany(webMetrics);
  await db.collection(COLLECTIONS.metrics).insertMany(apiMetrics);
  await db
    .collection(COLLECTIONS.processes)
    .insertMany([
      ...processesFor(web._id, webMetrics, ["node", "mongod", "nginx", "sshd"]),
      ...processesFor(db01._id, apiMetrics, ["dockerd", "node", "nginx", "sshd"]),
    ]);

  // 4. Logs, including each crash's last words.
  const logs = [...logsFor(web._id, now, 5, true), ...logsFor(db01._id, now, 7, false)];
  const line = (serverId: ObjectId, t: number, source: string, level: v1.LogLevel, text: string): LogDoc => ({
    _id: new ObjectId(),
    t: new Date(t),
    serverId,
    source,
    level,
    line: text,
    sev: LOG_SEVERITY[level],
  });
  logs.push(
    line(
      web._id,
      oomAt - 60_000,
      "crashlab",
      "warn",
      JSON.stringify({ level: "warn", msg: "heap used 1.5 GB" }),
    ),
    line(
      web._id,
      oomAt - 1_000,
      "kernel",
      "error",
      "Out of memory: Killed process 4121 (node) total-vm:1845220kB, anon-rss:1601234kB",
    ),
    line(
      db01._id,
      diskAt - 5_000,
      "crashlab",
      "error",
      JSON.stringify({ level: "error", msg: "ENOSPC: no space left on device, write" }),
    ),
  );
  await db.collection<LogDoc>(COLLECTIONS.logs).insertMany(logs);

  // 5. Incidents with evidence and reports.
  const incidents: IncidentDoc[] = [];
  const evidence: EvidenceDoc[] = [];
  const reports: ReportDoc[] = [];

  function addIncident(args: {
    server: ServerDoc;
    at: number;
    title: string;
    severity: v1.Severity;
    target: string;
    kind: v1.Crash["kind"];
    checks: v1.CheckResult[];
    report: v1.ReportContent;
    source: "rule" | "ai";
    ruleId?: string;
    confidence: v1.Confidence;
    status?: "open" | "resolved";
  }): void {
    const incidentId = new ObjectId();
    const evidenceId = new ObjectId();
    const reportId = new ObjectId();
    const at = new Date(args.at);
    incidents.push({
      _id: incidentId,
      serverId: args.server._id,
      kind: "crash",
      title: args.title,
      severity: args.severity,
      status: args.status ?? "open",
      startedAt: at,
      window: { from: new Date(args.at - 10 * 60_000), to: at },
      evidenceId,
      reportId,
    });
    evidence.push({
      _id: evidenceId,
      incidentId,
      serverId: args.server._id,
      crash: { kind: args.kind, target: args.target, at },
      checks: args.checks,
      collectedAt: new Date(args.at + 7_000),
      receivedAt: new Date(args.at + 9_000),
    });
    reports.push({
      _id: reportId,
      incidentId,
      source: args.source,
      ...(args.ruleId ? { ruleId: args.ruleId } : {}),
      confidence: args.confidence,
      createdAt: new Date(args.at + (args.source === "ai" ? 20_000 : 10_000)),
      ...args.report,
    });
  }

  addIncident({
    server: web,
    at: oomAt,
    title: "crashlab.service was killed for using too much memory (likely a memory leak)",
    severity: "critical",
    target: "crashlab.service",
    kind: "oom_kill",
    source: "rule",
    ruleId: "oom_memory_leak",
    confidence: "high",
    status: "resolved",
    checks: [
      check(
        "what_died",
        true,
        { target: "crashlab.service", kind: "oom_kill", result: "oom-kill", uptimeSeconds: 582 },
        "ActiveState=failed\nResult=oom-kill",
      ),
      check(
        "kernel_log",
        false,
        { oomKills: 1, oomVictim: "node", oomVictimPid: 4121 },
        "kernel: Out of memory: Killed process 4121 (node) anon-rss:1601234kB",
      ),
      check("memory", true, { totalMb: 1987, usedPct: 41.2, availableMb: 1168 }, "Mem: 1987 819 702"),
    ],
    report: {
      whatHappened:
        "The server ran out of memory and Linux stopped node to protect itself. That took crashlab.service down.",
      why: [
        "The kernel log shows Linux killed node because the server had no memory left.",
        "Right after the kill, memory use dropped to 41%, so the rest of the server is fine. One process was using far more than it should.",
        "crashlab.service had been running for 582 seconds before it died. Memory that grows over time until a crash usually means a memory leak in the app.",
      ],
      evidenceLines: [
        { source: "kernel_log", text: "Out of memory: Killed process 4121 (node) anon-rss:1601234kB" },
        { source: "what_died", text: "result = oom-kill, uptime 582 s" },
      ],
      fixNow: [
        {
          text: "Start the service again so your site is back up.",
          command: "sudo systemctl restart crashlab.service",
        },
        {
          text: "Watch its memory for a few minutes. If it keeps climbing, the leak is still there.",
          command: "watch -n 5 'ps -o pid,rss,etime,cmd -C node'",
        },
      ],
      prevent:
        "Ask the app's developers to look for a memory leak. Until it is fixed, cap the service's memory (MemoryMax=) so systemd restarts only that service.",
    },
  });

  addIncident({
    server: db01,
    at: diskAt,
    title: "Disk full: Docker container logs filled it up",
    severity: "critical",
    target: "crashlab.service",
    kind: "service_failed",
    source: "rule",
    ruleId: "disk_full_docker_logs",
    confidence: "high",
    checks: [
      check(
        "what_died",
        true,
        { target: "crashlab.service", kind: "service_failed", result: "exit-code" },
        "ActiveState=failed\nResult=exit-code",
      ),
      check(
        "disk",
        false,
        { rootUsedPct: 99, maxUsedPct: 99, maxUsedMount: "/", biggestFolderMb: 21400 },
        "/dev/root 29G 29G 120M 99% /\n21G /var/lib/docker/containers",
      ),
    ],
    report: {
      whatHappened:
        "The disk on / is 99% full, so crashlab.service could not write what it needed and stopped. Most of the space is Docker container logs.",
      why: [
        "The disk on / is 99% full.",
        "The biggest folder is /var/lib/docker/containers (21400 MB). That is where Docker keeps the output of every container.",
        "By default Docker never deletes these logs, so a chatty container slowly fills the disk.",
      ],
      evidenceLines: [
        { source: "disk", text: "/dev/root 29G 29G 120M 99% /" },
        { source: "disk", text: "21G /var/lib/docker/containers" },
      ],
      fixNow: [
        {
          text: "See which container's log is the biggest.",
          command: "sudo du -h -d 1 /var/lib/docker/containers | sort -h | tail -5",
        },
        {
          text: "Empty the container log files (the containers keep running).",
          command: "sudo sh -c 'truncate -s 0 /var/lib/docker/containers/*/*-json.log'",
        },
        { text: "Start the service again.", command: "sudo systemctl restart crashlab.service" },
      ],
      prevent:
        "Tell Docker to rotate logs: set max-size and max-file under log-opts in /etc/docker/daemon.json, then restart Docker.",
    },
  });

  // The third crash matches no rule, so this is what an AI-written report looks like.
  addIncident({
    server: web,
    at: now - 40 * 60_000,
    title: "worker.service stopped unexpectedly",
    severity: "warning",
    target: "worker.service",
    kind: "service_failed",
    source: "ai",
    confidence: "medium",
    checks: [
      check(
        "what_died",
        true,
        { target: "worker.service", kind: "service_failed", result: "exit-code", exitCode: 1 },
        "ActiveState=failed\nResult=exit-code\nExecMainStatus=1",
      ),
      check(
        "service_logs",
        false,
        { lines: 4, errorLines: 1, lastError: "Unhandled promise rejection: queue connection reset" },
        "worker started\nprocessing job 118\nUnhandled promise rejection: queue connection reset",
      ),
    ],
    report: {
      whatHappened: "worker.service exited with an error after losing its connection to the job queue.",
      why: [
        "The service's own log ends with 'Unhandled promise rejection: queue connection reset'.",
        "Nothing else on the server looks wrong: memory, disk and CPU were normal, so this points at the app or its queue rather than the machine.",
      ],
      evidenceLines: [
        { source: "service_logs", text: "Unhandled promise rejection: queue connection reset" },
      ],
      fixNow: [
        { text: "Start the service again.", command: "sudo systemctl restart worker.service" },
        { text: "Check that the queue server is reachable.", command: "systemctl status redis-server" },
      ],
      prevent:
        "Ask the developers to handle lost queue connections by retrying instead of exiting, and let systemd restart the service automatically (Restart=on-failure).",
    },
  });

  await db.collection<IncidentDoc>(COLLECTIONS.incidents).insertMany(incidents);
  await db.collection<EvidenceDoc>(COLLECTIONS.evidence).insertMany(evidence);
  await db.collection<ReportDoc>(COLLECTIONS.reports).insertMany(reports);
  await db.collection<AlertChannelDoc>(COLLECTIONS.alertChannels).insertOne({
    _id: new ObjectId(),
    userId,
    type: "discord",
    name: "Team Discord (demo, not sent anywhere)",
    enabled: false,
    target: "demo-not-a-real-target",
    last4: "demo",
    createdAt: new Date(now),
  });

  console.log(
    `Seeded "${client.db().databaseName}": ${webMetrics.length + apiMetrics.length} metric points, ${logs.length} log lines, ${incidents.length} incidents.`,
  );
  console.log(`Sign in at http://localhost:3000/login with ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
} finally {
  await client.close();
}
