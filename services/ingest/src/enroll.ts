// The only part of ingest that writes to MongoDB: enrollment happens once per server, and the
// token check and key creation must be one atomic step so a token can never be used twice.
import { AppError, liveChannel, v1 } from "@blackbox/shared";
import { newApiKey, sha256Hex, type ServerDoc } from "@blackbox/shared/server";
import type { RequestHandler } from "express";
import type { Redis } from "ioredis";
import type { Collection } from "mongodb";
import type { IngestMetrics } from "./ingest-metrics.js";

export interface EnrollDeps {
  servers: Collection<ServerDoc>;
  publisher: Redis;
  metrics: IngestMetrics;
  now: () => Date;
}

export function enrollHandler(deps: EnrollDeps): RequestHandler {
  return async (req, res) => {
    const body = v1.EnrollRequestSchema.parse(req.body);
    const now = deps.now();
    const apiKey = newApiKey();
    const server = await deps.servers.findOneAndUpdate(
      { enrollTokenHash: sha256Hex(body.token), enrollExpiresAt: { $gt: now } },
      {
        $set: {
          keyHash: sha256Hex(apiKey),
          status: "online",
          hostname: body.hostname,
          os: body.os,
          agentVersion: body.agentVersion,
          lastSeenAt: now,
        },
        // Clearing the token in the same update is what makes it single-use.
        $unset: { enrollTokenHash: "", enrollExpiresAt: "" },
      },
      { returnDocument: "after", projection: { _id: 1 } },
    );
    if (!server) {
      deps.metrics.enrollments.inc({ result: "rejected" });
      throw new AppError("invalid_token", "This enrollment token is invalid, expired or already used.", 401);
    }
    const serverId = server._id.toHexString();
    deps.metrics.enrollments.inc({ result: "ok" });
    req.log.info({ serverId }, "server enrolled");

    // The onboarding screen is waiting for exactly this moment.
    const event: v1.LiveEvent = { type: "status", serverId, status: "online", at: now.toISOString() };
    await deps.publisher.publish(liveChannel(serverId), JSON.stringify(event)).catch((err: unknown) => {
      req.log.warn({ err }, "could not publish enrollment status");
    });

    const response: v1.EnrollResponse = { serverId, apiKey };
    res.status(200).json(response);
  };
}
