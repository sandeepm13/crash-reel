import type { z } from "zod";
import type { ErrorBodySchema, ErrorCode } from "./contracts/v1/errors.js";

export type ErrorBody = z.infer<typeof ErrorBodySchema>;

/** The only error type routes throw; the error middleware turns it into ErrorBody. */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly httpStatus: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }

  toBody(): ErrorBody {
    const body: ErrorBody = { error: { code: this.code, message: this.message } };
    if (this.details !== undefined) body.error.details = this.details;
    return body;
  }
}
