import { v1 } from "@blackbox/shared";
import type { z } from "zod";

/** An error the api answered with, or a network failure. `message` is always safe to show. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    /** Field-level problems, keyed by field name, when the api sent them. */
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function fieldsFrom(details: unknown): Record<string, string> {
  if (!Array.isArray(details)) return {};
  const fields: Record<string, string> = {};
  for (const item of details as { path?: unknown; message?: unknown }[]) {
    if (typeof item.path === "string" && typeof item.message === "string") {
      fields[item.path] ??= item.message;
    }
  }
  return fields;
}

async function toApiError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string; details?: unknown } };
    return new ApiError(
      body.error?.message ?? "Something went wrong.",
      res.status,
      body.error?.code ?? "unknown",
      fieldsFrom(body.error?.details),
    );
  } catch {
    return new ApiError("Something went wrong.", res.status, "unknown");
  }
}

let redirecting = false;
function sessionExpired() {
  if (typeof window === "undefined" || redirecting) return;
  const path = window.location.pathname;
  if (path === "/login" || path === "/signup" || path === "/") return;
  redirecting = true;
  window.location.assign(`/login?next=${encodeURIComponent(path + window.location.search)}`);
}

export interface RequestOptions {
  method?: "GET" | "POST" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  signal?: AbortSignal;
}

/** Calls the api, and checks the answer against the shared schema so a mismatch fails loudly. */
export async function api<S extends z.ZodType>(
  path: string,
  schema: S | null,
  { method = "GET", body, query, signal }: RequestOptions = {},
): Promise<S extends z.ZodType ? z.output<S> : void> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const qs = params.size ? `?${params}` : "";
  let res: Response;
  try {
    res = await fetch(`/api${path}${qs}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if ((err as { name?: string }).name === "AbortError") throw err;
    throw new ApiError("Can't reach the server. Check your connection and try again.", 0, "network");
  }
  if (res.status === 401 && !path.startsWith("/auth/login") && !path.startsWith("/auth/signup")) {
    sessionExpired();
  }
  if (!res.ok) throw await toApiError(res);
  if (schema === null || res.status === 204) return undefined as never;
  const json: unknown = await res.json();
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiError("The server sent something unexpected. Try refreshing.", 502, "bad_response");
  }
  return parsed.data as never;
}

export { v1 };
