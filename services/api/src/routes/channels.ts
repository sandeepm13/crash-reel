import { AppError, JOB_NAMES, v1 } from "@blackbox/shared";
import {
  encryptSecret,
  hitRateLimit,
  type AlertChannelDoc,
  type Queues,
  type RedisKeys,
} from "@blackbox/shared/server";
import { Router } from "express";
import type { Redis } from "ioredis";
import { ObjectId } from "mongodb";
import { currentUser } from "../guards.js";
import { parseId } from "../ownership.js";
import type { Stores } from "../stores.js";

export const MAX_CHANNELS_PER_USER = 10;
const TEST_LIMIT_PER_MINUTE = 5;

export interface ChannelsDeps {
  stores: Stores;
  redis: Redis;
  keys: RedisKeys;
  queues: Queues;
  encryptionKey: Buffer;
  now: () => Date;
}

/** Enough to tell two channels apart, far too little to use the webhook. */
const hint = (last4: string): string => `…${last4}`;

function toChannel(doc: AlertChannelDoc): v1.AlertChannel {
  return {
    id: doc._id.toHexString(),
    type: doc.type,
    name: doc.name,
    enabled: doc.enabled,
    targetHint: hint(doc.last4),
    createdAt: doc.createdAt.toISOString(),
  };
}

export function channelsRouter(deps: ChannelsDeps): Router {
  const { stores } = deps;
  const router = Router();

  router.get("/", async (_req, res) => {
    const channels = await stores.alertChannels
      .find({ userId: currentUser(res.locals) })
      .sort({ createdAt: 1 })
      .limit(MAX_CHANNELS_PER_USER)
      .toArray();
    res.json({ channels: channels.map(toChannel) });
  });

  router.post("/", async (req, res) => {
    const userId = currentUser(res.locals);
    const body = v1.CreateAlertChannelRequestSchema.parse(req.body);
    if ((await stores.alertChannels.countDocuments({ userId })) >= MAX_CHANNELS_PER_USER) {
      throw new AppError("conflict", `You can have at most ${MAX_CHANNELS_PER_USER} alert channels.`, 409);
    }
    const doc: AlertChannelDoc = {
      _id: new ObjectId(),
      userId,
      type: body.type,
      name: body.name,
      enabled: true,
      // Encrypted before it touches the database; the worker decrypts it only at send time.
      target: encryptSecret(body.target, deps.encryptionKey),
      last4: body.target.slice(-4),
      createdAt: deps.now(),
    };
    await stores.alertChannels.insertOne(doc);
    res.status(201).json({ channel: toChannel(doc) });
  });

  router.delete("/:id", async (req, res) => {
    const result = await stores.alertChannels.deleteOne({
      _id: parseId(req.params.id),
      userId: currentUser(res.locals),
    });
    if (result.deletedCount === 0) throw new AppError("not_found", "Not found.", 404);
    res.status(204).end();
  });

  router.post("/:id/test", async (req, res) => {
    const userId = currentUser(res.locals);
    const channel = await stores.alertChannels.findOne({ _id: parseId(req.params.id), userId });
    if (!channel) throw new AppError("not_found", "Not found.", 404);
    // A test posts to a real webhook, so it is limited, or the button could be used to spam one.
    const limit = await hitRateLimit(
      deps.redis,
      deps.keys.rateLimit("alert-test", userId.toHexString()),
      TEST_LIMIT_PER_MINUTE,
      60,
    );
    if (!limit.allowed) {
      res.setHeader("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError("rate_limited", "Too many test messages. Try again in a minute.", 429);
    }
    await deps.queues.alerts.add(
      JOB_NAMES.testAlert,
      { channelId: channel._id.toHexString() },
      { attempts: 1 },
    );
    res.status(202).json({ queued: true });
  });

  return router;
}
