import { z } from "zod";

/** ISO-8601 UTC timestamp ("Z" offset only), the only time format in JSON (CLAUDE.md rule 8). */
export const IsoDateTime = z.iso.datetime({
  error: (issue) =>
    issue.input === undefined ? "is required" : "must be an ISO-8601 UTC time like 2026-01-01T00:00:00Z",
});

/** MongoDB ObjectId as a 24-char hex string. */
export const ObjectIdString = z.string().regex(/^[0-9a-f]{24}$/, "must be a 24-character hex id");

export const Percent = z.number().min(0).max(100);

export const ServerStatus = z.enum(["pending", "online", "offline"]);
export type ServerStatus = z.infer<typeof ServerStatus>;

const encoder = new TextEncoder();

/** A string capped in UTF-8 bytes (not characters), for raw command output sent over the wire. */
export function maxBytes(limit: number) {
  return z
    .string()
    .max(limit)
    .refine((s) => encoder.encode(s).length <= limit, { message: `must be at most ${limit} bytes` });
}
