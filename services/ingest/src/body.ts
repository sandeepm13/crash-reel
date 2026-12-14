import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { AppError } from "@blackbox/shared";
import type { Request, RequestHandler } from "express";

const gunzipAsync = promisify(gunzip);

export interface BodyLimits {
  /** Bytes on the wire (compressed or not). */
  maxRawBytes: number;
  /** Bytes after gunzip: blocks "zip bombs" that inflate a small upload into gigabytes. */
  maxInflatedBytes: number;
}

function readRaw(req: Request, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    req.on("data", (chunk: Buffer) => {
      if (failed) return;
      size += chunk.length;
      if (size > maxBytes) {
        failed = true;
        reject(new AppError("payload_too_large", `The request body is larger than ${maxBytes} bytes.`, 413));
        req.resume(); // drain the rest so the client gets our 413 instead of a reset connection
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!failed) resolve(Buffer.concat(chunks));
    });
    req.on("error", reject);
  });
}

async function inflate(raw: Buffer, maxBytes: number): Promise<Buffer> {
  try {
    // maxOutputLength makes zlib stop (and throw) as soon as the output passes the limit,
    // so a bomb never gets the chance to fill memory.
    return await gunzipAsync(raw, { maxOutputLength: maxBytes });
  } catch (err) {
    if (err instanceof RangeError || (err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") {
      throw new AppError("payload_too_large", `The unzipped body is larger than ${maxBytes} bytes.`, 413);
    }
    throw new AppError("bad_request", "The gzip body could not be decompressed.", 400);
  }
}

/** Reads a JSON body, optionally gzip-compressed, with separate raw and unzipped limits. */
export function jsonBody(limits: BodyLimits): RequestHandler {
  return async (req, _res, next) => {
    if (!req.is("application/json")) {
      throw new AppError("unsupported_media_type", "Send JSON with Content-Type: application/json.", 415);
    }
    const length = Number(req.headers["content-length"] ?? 0);
    if (length > limits.maxRawBytes) {
      throw new AppError(
        "payload_too_large",
        `The request body is larger than ${limits.maxRawBytes} bytes.`,
        413,
      );
    }
    const encoding = (req.headers["content-encoding"] ?? "identity").toLowerCase();
    if (encoding !== "identity" && encoding !== "gzip") {
      throw new AppError("unsupported_media_type", "Only gzip Content-Encoding is supported.", 415);
    }
    const raw = await readRaw(req, limits.maxRawBytes);
    const text = (encoding === "gzip" ? await inflate(raw, limits.maxInflatedBytes) : raw).toString("utf8");
    if (encoding !== "gzip" && raw.length > limits.maxInflatedBytes) {
      throw new AppError("payload_too_large", "The request body is too large.", 413);
    }
    try {
      req.body = JSON.parse(text) as unknown;
    } catch {
      throw new AppError("bad_request", "The request body is not valid JSON.", 400);
    }
    next();
  };
}
