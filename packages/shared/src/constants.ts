export const SHUTDOWN_GRACE_MS = 25_000;
export const PORTS = { api: 4000, ingest: 4100, crashlab: 5000, web: 3000, workerMetrics: 9464 } as const;

/** The agent records and sends one batch every 5 seconds. */
export const BATCH_INTERVAL_SECONDS = 5;
/** Metrics, processes and logs are deleted after 7 days. */
export const RETENTION_DAYS = 7;
export const RETENTION_SECONDS = RETENTION_DAYS * 24 * 60 * 60;
/** The replay and incident window covers the 10 minutes before a crash. */
export const REPLAY_WINDOW_MINUTES = 10;

export const BATCH_LIMITS = {
  /** 10 minutes of 5-second points: enough for an agent catching up after a short outage. */
  metricPoints: 120,
  logLines: 5000,
  logLineChars: 4000,
  topProcesses: 10,
} as const;

export const EVIDENCE_RAW_MAX_BYTES = 4096;
export const LIVE_LOG_LINES_MAX = 50;

export const QUEUES = {
  batches: "batches",
  evidence: "evidence",
  explain: "explain",
  alerts: "alerts",
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Job names inside the batches queue: discovery reports share it with metric batches. */
export const JOB_NAMES = {
  batch: "batch",
  discovery: "discovery",
  evidence: "evidence",
  /** Evidence queue: write the report for a threshold incident (it has no evidence bundle). */
  thresholdReport: "threshold-report",
  explain: "explain",
  alerts: "alerts",
  /** Alerts queue: send a sample message to one channel (the "Send test" button). */
  testAlert: "test-alert",
} as const;

/** Redis pub/sub channel the worker publishes a server's live events on. */
export const liveChannel = (serverId: string): string => `live:server:${serverId}`;
/** Pattern the api psubscribes to, covering every server. */
export const LIVE_CHANNEL_PATTERN = "live:server:*";
/** Parses a live channel name back to its server id, or null if it isn't one. */
export function serverIdFromLiveChannel(channel: string): string | null {
  const match = /^live:server:([0-9a-f]{24})$/.exec(channel);
  return match?.[1] ?? null;
}
/** Socket.IO room for one server's owner. */
export const serverRoom = (serverId: string): string => `server:${serverId}`;
