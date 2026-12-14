import { AppError } from "@blackbox/shared";
import type { CookieOptions, Response } from "express";
import { SignJWT, jwtVerify } from "jose";

export const SESSION_COOKIE = "bb_session";
export const SESSION_DAYS = 7;
const SESSION_SECONDS = SESSION_DAYS * 24 * 60 * 60;
const ISSUER = "blackbox-api";

export interface SessionSettings {
  secret: string;
  /** True when the dashboard is served over https: the cookie is then never sent over plain http. */
  secure: boolean;
}

const encode = (secret: string) => new TextEncoder().encode(secret);

/** A signed token holding only the user id. HS256 is pinned on verify so a token can't pick its own algorithm. */
export async function signSession(userId: string, settings: SessionSettings): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(encode(settings.secret));
}

/** Returns the user id, or null for anything wrong with the token (bad signature, expired, ...). */
export async function verifySession(token: string, settings: SessionSettings): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, encode(settings.secret), {
      algorithms: ["HS256"],
      issuer: ISSUER,
    });
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

function cookieOptions(settings: SessionSettings): CookieOptions {
  // Lax still sends the cookie when a user follows a link to the dashboard, which strict would not.
  return { httpOnly: true, secure: settings.secure, sameSite: "lax", path: "/" };
}

export async function startSession(res: Response, userId: string, settings: SessionSettings): Promise<void> {
  res.cookie(SESSION_COOKIE, await signSession(userId, settings), {
    ...cookieOptions(settings),
    maxAge: SESSION_SECONDS * 1000,
  });
}

export function endSession(res: Response, settings: SessionSettings): void {
  res.clearCookie(SESSION_COOKIE, cookieOptions(settings));
}

/** Reads one cookie from a Cookie header. Used for HTTP requests and the Socket.IO handshake. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0 || part.slice(0, index).trim() !== name) continue;
    const raw = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(raw.startsWith('"') ? raw.slice(1, -1) : raw);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function unauthorized(): AppError {
  return new AppError("unauthorized", "Please sign in.", 401);
}
