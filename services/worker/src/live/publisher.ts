import { LIVE_LOG_LINES_MAX, liveChannel, v1 } from "@blackbox/shared";
import type { Logger } from "@blackbox/shared/server";
import type { Redis } from "ioredis";

export interface LivePublisher {
  publish(event: v1.LiveEvent): Promise<void>;
}

/**
 * Publishes a live event on live:server:<id>. Every event is checked against the shared schema
 * first, so the browser never receives a shape the contract doesn't promise. Live updates are
 * best effort: a failure is logged, never fatal to the job.
 */
export function createLivePublisher(redis: Redis, logger: Logger): LivePublisher {
  return {
    async publish(event) {
      try {
        const valid = v1.LiveEventSchema.parse(event);
        await redis.publish(liveChannel(valid.serverId), JSON.stringify(valid));
      } catch (err) {
        logger.warn({ err, type: event.type }, "live event not published");
      }
    },
  };
}

const SEVERITY: Record<v1.LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3, fatal: 4 };

/** At most 50 lines for the live tail: errors first, then the newest of the rest. */
export function pickLiveLines(lines: v1.LogLine[]): v1.LogLine[] {
  const serious = lines.filter((l) => SEVERITY[l.level] >= SEVERITY.error).slice(-LIVE_LOG_LINES_MAX);
  const room = LIVE_LOG_LINES_MAX - serious.length;
  const rest = room > 0 ? lines.filter((l) => SEVERITY[l.level] < SEVERITY.error).slice(-room) : [];
  return [...serious, ...rest];
}
