import { AppError, v1 } from "@blackbox/shared";
import { hitRateLimit, sha256Hex, type RedisKeys, type UserDoc } from "@blackbox/shared/server";
import bcrypt from "bcryptjs";
import { Router } from "express";
import type { Redis } from "ioredis";
import { ObjectId } from "mongodb";
import { requireUser } from "../guards.js";
import { endSession, startSession, unauthorized, type SessionSettings } from "../session.js";
import type { Stores } from "../stores.js";

const LOGIN_WINDOW_SECONDS = 15 * 60;
const SIGNUP_WINDOW_SECONDS = 60 * 60;

export interface AuthDeps {
  stores: Stores;
  redis: Redis;
  keys: RedisKeys;
  session: SessionSettings;
  bcryptCost: number;
  loginMaxAttempts: number;
  signupMaxPerHour: number;
}

const toUser = (doc: UserDoc): v1.User => ({
  id: doc._id.toHexString(),
  email: doc.email,
  createdAt: doc.createdAt.toISOString(),
});

function tooMany(res: { setHeader: (name: string, value: string) => unknown }, retryAfter: number): never {
  res.setHeader("Retry-After", String(retryAfter));
  throw new AppError("rate_limited", "Too many attempts. Try again later.", 429);
}

export function authRouter(deps: AuthDeps): Router {
  const { stores, redis, keys, session } = deps;
  const router = Router();
  // Hashed against a user that does not exist, so "no such email" takes as long as "wrong password".
  const decoyHash = bcrypt.hashSync("decoy-password-1", deps.bcryptCost);

  router.post("/signup", async (req, res) => {
    const limit = await hitRateLimit(
      redis,
      keys.rateLimit("signup", req.ip ?? "unknown"),
      deps.signupMaxPerHour,
      SIGNUP_WINDOW_SECONDS,
    );
    if (!limit.allowed) tooMany(res, limit.retryAfterSeconds);
    const body = v1.SignupRequestSchema.parse(req.body);
    const user: UserDoc = {
      _id: new ObjectId(),
      email: body.email,
      passwordHash: await bcrypt.hash(body.password, deps.bcryptCost),
      createdAt: new Date(),
    };
    try {
      await stores.users.insertOne(user);
    } catch (err) {
      if ((err as { code?: number }).code === 11000) {
        throw new AppError("conflict", "An account with this email already exists.", 409);
      }
      throw err;
    }
    await startSession(res, user._id.toHexString(), session);
    res.status(201).json(toUser(user));
  });

  router.post("/login", async (req, res) => {
    const body = v1.LoginRequestSchema.parse(req.body);
    // Per email and IP: one person guessing can't lock the real owner out from another network.
    const attemptKey = keys.rateLimit("login", sha256Hex(`${body.email}|${req.ip ?? "unknown"}`));
    const limit = await hitRateLimit(redis, attemptKey, deps.loginMaxAttempts, LOGIN_WINDOW_SECONDS);
    if (!limit.allowed) tooMany(res, limit.retryAfterSeconds);
    const user = await stores.users.findOne({ email: body.email });
    const ok = await bcrypt.compare(body.password, user?.passwordHash ?? decoyHash);
    if (!user || !ok) throw new AppError("unauthorized", "Email or password is wrong.", 401);
    await startSession(res, user._id.toHexString(), session);
    res.json(toUser(user));
  });

  router.post("/logout", (_req, res) => {
    endSession(res, session);
    res.status(204).end();
  });

  router.post("/password", requireUser(session, stores), async (req, res) => {
    const body = v1.ChangePasswordRequestSchema.parse(req.body);
    const user = await stores.users.findOne({ _id: res.locals.userId });
    if (!user) throw unauthorized();
    // Same attempt limit as login: this endpoint is also a way to guess the current password.
    const limit = await hitRateLimit(
      redis,
      keys.rateLimit("password", user._id.toHexString()),
      deps.loginMaxAttempts,
      LOGIN_WINDOW_SECONDS,
    );
    if (!limit.allowed) tooMany(res, limit.retryAfterSeconds);
    if (!(await bcrypt.compare(body.currentPassword, user.passwordHash))) {
      throw new AppError("validation_failed", "The current password is wrong.", 400, [
        { path: "currentPassword", message: "is wrong" },
      ]);
    }
    const passwordHash = await bcrypt.hash(body.newPassword, deps.bcryptCost);
    await stores.users.updateOne({ _id: user._id }, { $set: { passwordHash } });
    res.status(204).end();
  });

  router.get("/me", requireUser(session, stores), async (_req, res) => {
    const user = await stores.users.findOne({ _id: res.locals.userId });
    if (!user) throw unauthorized();
    res.json(toUser(user));
  });

  return router;
}
