import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";

/**
 * An ObjectId derived from a seed (a job id, an incident id). A retried job then computes the
 * same id and finds its own earlier work instead of creating a duplicate.
 */
export function deterministicId(seed: string): ObjectId {
  return new ObjectId(createHash("sha256").update(seed).digest().subarray(0, 12));
}
