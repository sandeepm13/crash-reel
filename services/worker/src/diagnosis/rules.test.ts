import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { v1 } from "@blackbox/shared";
import { describe, expect, it } from "vitest";
import { crashContext, type DiagnosisContext } from "./context.js";
import { bestMatch, compare, matchRule, renderReport, slopePerMinute } from "./engine.js";
import { RuleFileError, loadRules } from "./loader.js";

const rulesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../rules");
const rules = loadRules(rulesDir);
const rule = (id: string) => rules.find((r) => r.id === id)!;

type Facts = Record<string, string | number | boolean>;
const check = (id: v1.CheckId, ok: boolean, facts: Facts = {}, raw = "", error?: string): v1.CheckResult => ({
  id,
  ok,
  durationMs: 10,
  facts,
  raw,
  ...(error ? { error } : {}),
});

/** A healthy baseline; each fixture overrides the checks that tell its story. */
function bundle(kind: v1.CrashKind, overrides: v1.CheckResult[] = [], target = "crashlab.service") {
  const base: v1.CheckResult[] = [
    check("what_died", true, { target, kind, uptimeSeconds: 900, exitCode: 1 }),
    check("kernel_log", true, { oomKills: 0 }),
    check("memory", true, {
      usedPct: 40,
      totalMb: 2000,
      availableMb: 1200,
      topProcess: "mongod",
      topProcessMemMb: 300,
    }),
    check("disk", true, { maxUsedPct: 40, maxUsedMount: "/" }),
    check("inodes", true, { maxUsedPct: 10, maxUsedMount: "/" }),
    check("service_logs", true, {}, ""),
    check("recent_changes", true, { packagesChanged24h: 0 }),
    check("config_check", true, { nginxConfigOk: true }),
    check("ports", true, {}),
    check("certificates", true, { certificates: 1, expired: 0 }),
    check("clock", true, { synchronized: true, ntpService: "active" }),
  ];
  const ids = new Set(overrides.map((o) => o.id));
  return {
    crash: { kind, target, at: "2026-03-01T14:10:00.000Z" },
    checks: [...base.filter((c) => !ids.has(c.id)), ...overrides],
  };
}

const ctxOf = (b: ReturnType<typeof bundle>): DiagnosisContext => crashContext(b);
const winner = (b: ReturnType<typeof bundle>) => bestMatch(rules, ctxOf(b))?.rule.id;

const KILL = "kernel: Out of memory: Killed process 4121 (node) total-vm:1845220kB, anon-rss:1601234kB";

const FIXTURES: Array<{ rule: string; bundle: ReturnType<typeof bundle> }> = [
  {
    rule: "oom_memory_leak",
    bundle: bundle("oom_kill", [
      check("kernel_log", false, { oomKills: 1, oomVictim: "node" }, KILL),
      check("memory", true, { usedPct: 35, totalMb: 2000, availableMb: 1300 }),
    ]),
  },
  {
    rule: "oom_server_too_small",
    bundle: bundle("oom_kill", [
      check("kernel_log", false, { oomKills: 1, oomVictim: "node" }, KILL),
      check("memory", false, {
        usedPct: 93,
        totalMb: 1000,
        availableMb: 70,
        topProcess: "mongod",
        topProcessMemMb: 600,
      }),
    ]),
  },
  {
    rule: "disk_full_docker_logs",
    bundle: bundle("service_failed", [
      check(
        "disk",
        false,
        {
          maxUsedPct: 98,
          maxUsedMount: "/",
          biggestFolder: "/var/lib/docker/containers",
          biggestFolderMb: 18432,
        },
        "18432 /var/lib/docker/containers/abc/abc-json.log",
      ),
    ]),
  },
  {
    rule: "disk_full_general",
    bundle: bundle("service_failed", [
      check(
        "disk",
        false,
        { maxUsedPct: 96, maxUsedMount: "/", biggestFolder: "/var/backups", biggestFolderMb: 9000 },
        "9000 /var/backups",
      ),
    ]),
  },
  {
    rule: "inodes_exhausted",
    bundle: bundle("service_failed", [check("inodes", false, { maxUsedPct: 99, maxUsedMount: "/" })]),
  },
  {
    rule: "port_already_in_use",
    bundle: bundle("service_failed", [
      check(
        "service_logs",
        false,
        { errorLines: 1 },
        "Error: listen EADDRINUSE: address already in use :::3000",
      ),
      check("ports", false, { usualPort: 3000, usualPortState: "taken", usualPortProcess: "node" }),
    ]),
  },
  {
    rule: "nginx_config_error",
    bundle: bundle(
      "service_failed",
      [
        check("config_check", false, {
          nginxConfigOk: false,
          nginxError: 'unknown directive "servr" in /etc/nginx/sites-enabled/app:4',
        }),
      ],
      "nginx.service",
    ),
  },
  {
    rule: "certificate_expired",
    bundle: bundle("service_failed", [
      check("certificates", false, {
        certificates: 1,
        expired: 1,
        soonestDomain: "shop.example.com",
        soonestExpiryDays: -3,
      }),
    ]),
  },
  {
    rule: "db_unreachable",
    bundle: bundle("service_failed", [
      check(
        "service_logs",
        false,
        { errorLines: 2 },
        "MongoServerSelectionError: connect ECONNREFUSED 127.0.0.1:27017",
      ),
    ]),
  },
  {
    rule: "missing_env_variable",
    bundle: bundle("service_failed", [
      check(
        "service_logs",
        false,
        { errorLines: 1 },
        "Error: environment variable STRIPE_SECRET_KEY is required",
      ),
    ]),
  },
  {
    rule: "crash_after_package_update",
    bundle: bundle("service_failed", [
      check("recent_changes", true, { packagesChanged24h: 3, packages: "libssl3, nodejs, curl" }),
    ]),
  },
  {
    rule: "clock_not_synced",
    bundle: bundle("service_failed", [
      check("clock", false, { synchronized: false, ntpService: "inactive" }),
    ]),
  },
];

describe("shipped rules", () => {
  it("loads all rule files and covers the 12 required crash rules", () => {
    const crashIds = rules.filter((r) => r.appliesTo === "crash").map((r) => r.id);
    expect(crashIds).toHaveLength(12);
    expect(FIXTURES.map((f) => f.rule).sort()).toEqual([...crashIds].sort());
  });

  it.each(FIXTURES)("$rule: matches its fixture and wins", ({ rule: id, bundle: b }) => {
    expect(matchRule(rule(id), ctxOf(b))).not.toBeNull();
    expect(winner(b)).toBe(id);
  });

  it.each(FIXTURES)(
    "$rule: renders a valid report with no unfilled placeholders",
    ({ rule: id, bundle: b }) => {
      const ctx = ctxOf(b);
      const report = renderReport(matchRule(rule(id), ctx)!, ctx);
      expect(v1.ReportContentSchema.safeParse(report).success).toBe(true);
      expect(JSON.stringify(report)).not.toMatch(/\{\{|<[a-z_.]+>/i);
      expect(report.evidenceLines.length).toBeGreaterThan(0);
    },
  );

  it("a healthy crash with no clues matches nothing", () => {
    expect(winner(bundle("service_failed"))).toBeUndefined();
  });

  it("does not call a short-lived process a leak", () => {
    const b = bundle("oom_kill", [
      check("kernel_log", false, { oomKills: 1, oomVictim: "node" }, KILL),
      check("what_died", true, { uptimeSeconds: 20, kind: "oom_kill", target: "crashlab.service" }),
    ]);
    expect(matchRule(rule("oom_memory_leak"), ctxOf(b))).toBeNull();
  });
});

describe("priority", () => {
  const dockerDisk = FIXTURES.find((f) => f.rule === "disk_full_docker_logs")!.bundle;

  it("prefers higher confidence over a more general match", () => {
    const ctx = ctxOf(dockerDisk);
    expect(matchRule(rule("disk_full_general"), ctx)).not.toBeNull();
    expect(winner(dockerDisk)).toBe("disk_full_docker_logs");
  });

  it("among equal confidence, the rule with more conditions wins", () => {
    const base = rules.find((r) => r.id === "oom_memory_leak")!;
    const loose = { ...base, id: "loose", when: base.when.slice(0, 2) };
    const strict = { ...base, id: "strict" };
    const ctx = ctxOf(FIXTURES[0]!.bundle);
    expect(bestMatch([loose, strict], ctx)?.rule.id).toBe("strict");
  });

  it("an expired certificate beats a generic package-update guess", () => {
    const b = bundle("service_failed", [
      check("certificates", false, { certificates: 1, expired: 1, soonestDomain: "a.example.com" }),
      check("recent_changes", true, { packagesChanged24h: 2, packages: "curl" }),
    ]);
    expect(winner(b)).toBe("certificate_expired");
  });
});

describe("placeholders", () => {
  it("fills target, facts and regex groups, and leaves commands shell safe", () => {
    const ctx = ctxOf(FIXTURES.find((f) => f.rule === "disk_full_docker_logs")!.bundle);
    const report = renderReport(matchRule(rule("disk_full_docker_logs"), ctx)!, ctx);
    expect(report.whatHappened).toContain("98%");
    expect(report.why.join(" ")).toContain("/var/lib/docker/containers");
    expect(report.fixNow.at(-1)?.command).toBe("sudo systemctl restart crashlab.service");
  });

  it("never puts unsafe evidence text into a command", () => {
    const b = bundle("service_failed", [
      check(
        "disk",
        false,
        { maxUsedPct: 96, maxUsedMount: "/", biggestFolder: "/tmp/x; rm -rf /", biggestFolderMb: 1 },
        "x",
      ),
    ]);
    const ctx = ctxOf(b);
    const report = renderReport(matchRule(rule("disk_full_general"), ctx)!, ctx);
    expect(report.fixNow[0]!.command).toBe("sudo du -xh -d 1 <biggest_folder> | sort -h | tail -15");
    expect(report.fixNow[0]!.command).not.toContain("rm -rf");
  });

  it("captures named regex groups", () => {
    const ctx = ctxOf(FIXTURES.find((f) => f.rule === "missing_env_variable")!.bundle);
    const report = renderReport(matchRule(rule("missing_env_variable"), ctx)!, ctx);
    expect(report.whatHappened).toContain("STRIPE_SECRET_KEY");
  });

  // The lines the crashlab demo app really logs (pino JSON), so the six demo scenarios stay covered.
  it.each([
    [
      "missing_env_variable",
      '{"level":60,"service":"crashlab","msg":"Missing required setting DATABASE_URL"}',
      "DATABASE_URL",
    ],
    [
      "db_unreachable",
      '{"level":50,"service":"crashlab","msg":"MongoServerSelectionError: connect ECONNREFUSED 127.0.0.1:27017"}',
      "MongoServerSelectionError",
    ],
  ])("%s matches what crashlab logs", (id, line, captured) => {
    const ctx = ctxOf(bundle("service_failed", [check("service_logs", false, { errorLines: 1 }, line)]));
    expect(winner(bundle("service_failed", [check("service_logs", false, { errorLines: 1 }, line)]))).toBe(
      id,
    );
    expect(JSON.stringify(renderReport(matchRule(rule(id), ctx)!, ctx))).toContain(captured);
  });

  it("reports the exact log lines that matched", () => {
    const ctx = ctxOf(FIXTURES.find((f) => f.rule === "port_already_in_use")!.bundle);
    const match = matchRule(rule("port_already_in_use"), ctx)!;
    expect(match.evidenceLines).toContainEqual({
      source: "service_logs",
      text: "Error: listen EADDRINUSE: address already in use :::3000",
    });
  });
});

describe("threshold rules", () => {
  const climbing = Array.from({ length: 20 }, (_, i) => ({
    t: Date.UTC(2026, 2, 1, 14, 0, i * 30),
    value: 60 + i * 1.5,
  }));
  const ctx = (series: Array<{ t: number; value: number }>): DiagnosisContext => ({
    kind: "threshold",
    checks: new Map(),
    windowLogs: [],
    incidentRule: "memory_high",
    trigger: { value: 91.4 },
    series: { memUsedPct: series },
  });

  it("memory_climbing_steadily needs a rising series; flat memory falls back to memory_high", () => {
    expect(bestMatch(rules, ctx(climbing))?.rule.id).toBe("memory_climbing_steadily");
    const flat = climbing.map((p) => ({ ...p, value: 92 }));
    expect(bestMatch(rules, ctx(flat))?.rule.id).toBe("memory_high");
  });

  it("renders the trigger value and cites the metric evidence", () => {
    const c = ctx(climbing);
    const report = renderReport(bestMatch(rules, c)!, c);
    expect(report.whatHappened).toContain("91%");
    expect(report.evidenceLines[0]).toMatchObject({ source: "metrics" });
  });

  it("error_storm_source names the log source", () => {
    const c: DiagnosisContext = {
      ...ctx([]),
      incidentRule: "error_storm",
      trigger: { value: 120, source: "nginx" },
    };
    const report = renderReport(bestMatch(rules, c)!, c);
    expect(report.whatHappened).toContain("nginx");
    expect(report.fixNow[0]!.command).toContain("-u nginx");
  });

  it("crash rules never apply to threshold incidents and vice versa", () => {
    expect(matchRule(rule("clock_not_synced"), ctx(climbing))).toBeNull();
    expect(matchRule(rule("memory_high"), ctxOf(bundle("service_failed")))).toBeNull();
  });
});

describe("engine helpers", () => {
  it("compare handles numbers, strings and booleans", () => {
    expect(compare(5, ">=", 5)).toBe(true);
    expect(compare("a", "==", "a")).toBe(true);
    expect(compare(false, "!=", true)).toBe(true);
    expect(compare("a", ">", "b")).toBe(false);
  });

  it("slopePerMinute is the least-squares rate", () => {
    expect(
      slopePerMinute([
        { t: 0, value: 0 },
        { t: 60_000, value: 2 },
        { t: 120_000, value: 4 },
      ]),
    ).toBeCloseTo(2);
    expect(slopePerMinute([{ t: 0, value: 1 }])).toBe(0);
  });
});

describe("rule file validation", () => {
  const dirWith = (files: Record<string, string>) => {
    const dir = mkdtempSync(path.join(tmpdir(), "rules-"));
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
    return dir;
  };
  const valid = (id: string) => `
id: ${id}
title: t
appliesTo: crash
confidence: high
when:
  - crash_kind_is: oom_kill
whatHappened: x
why: [y]
fixNow:
  - text: z
prevent: p
`;

  it("accepts a minimal valid rule", () => {
    expect(loadRules(dirWith({ "a.yaml": valid("a") }))).toHaveLength(1);
  });

  it("stops with a message naming the file and the problem", () => {
    const dir = dirWith({
      "good.yaml": valid("good"),
      "bad.yaml": valid("bad").replace("confidence: high", "confidence: certain"),
    });
    expect(() => loadRules(dir)).toThrow(RuleFileError);
    expect(() => loadRules(dir)).toThrow(/bad\.yaml: confidence/);
  });

  it.each([
    [
      "an invalid regex",
      valid("r").replace("crash_kind_is: oom_kill", "log_contains: '('"),
      /not a valid regular expression/,
    ],
    [
      "an unknown placeholder",
      valid("r").replace("whatHappened: x", "whatHappened: '{{nope}}'"),
      /unknown placeholder \{\{nope\}\}/,
    ],
    [
      "an unknown fact check",
      valid("r").replace("crash_kind_is: oom_kill", "{fact: nothing.x, op: '>', value: 1}"),
      /fact/,
    ],
    ["an unknown key", valid("r") + "extra: 1\n", /extra|Unrecognized/],
    ["an id that doesn't match the file name", valid("other"), /must match the file name/],
    ["broken YAML", "id: [oops", /not valid YAML/],
  ])("rejects %s", (_name, text, message) => {
    expect(() => loadRules(dirWith({ "r.yaml": text }))).toThrow(message);
  });

  it("rejects an empty rules directory", () => {
    expect(() => loadRules(dirWith({}))).toThrow(/no rule files/);
  });
});
