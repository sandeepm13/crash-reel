import { AppError } from "@blackbox/shared";
import type { RequestHandler } from "express";
import type { ObjectId } from "mongodb";
import { ObjectId as Oid } from "mongodb";
import { readCookie, SESSION_COOKIE, unauthorized, verifySession, type SessionSettings } from "./session.js";
import type { Stores } from "./stores.js";

declare module "express-serve-static-core" {
  interface Locals {
    /** Set by requireUser: the signed-in user. */
    userId?: ObjectId;
  }
}

const CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * CSRF defence, next to SameSite=Lax: a browser always sends Origin on a change, so one that
 * names another site is refused. Requests without Origin (curl, scripts) cannot be CSRF.
 */
export function checkOrigin(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, _res, next) => {
    const origin = req.headers.origin;
    if (CHANGING.has(req.method) && origin !== undefined && !allowed.has(origin)) {
      throw new AppError("forbidden", "This request came from an origin that is not allowed.", 403);
    }
    next();
  };
}

/** Accepts only JSON bodies: an HTML form post (the classic CSRF vector) is rejected outright. */
export const requireJson: RequestHandler = (req, _res, next) => {
  const hasBody =
    Number(req.headers["content-length"] ?? 0) > 0 || req.headers["transfer-encoding"] !== undefined;
  if (CHANGING.has(req.method) && hasBody && !req.is("application/json")) {
    throw new AppError("unsupported_media_type", "Send the body as application/json.", 415);
  }
  next();
};

export function requireUser(session: SessionSettings, stores: Stores): RequestHandler {
  return async (req, res, next) => {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    const userId = token ? await verifySession(token, session) : null;
    if (!userId || !/^[0-9a-f]{24}$/.test(userId)) throw unauthorized();
    // A deleted account must not keep working until its cookie expires.
    const user = await stores.users.findOne({ _id: new Oid(userId) }, { projection: { _id: 1 } });
    if (!user) throw unauthorized();
    res.locals.userId = user._id;
    next();
  };
}

/** The signed-in user's id; routes sit behind requireUser, so it is always set. */
export function currentUser(locals: { userId?: ObjectId }): ObjectId {
  if (!locals.userId) throw unauthorized();
  return locals.userId;
}
