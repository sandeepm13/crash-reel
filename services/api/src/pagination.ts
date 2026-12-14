import { AppError } from "@blackbox/shared";
import { ObjectId } from "mongodb";
import { z } from "zod";

const CursorSchema = z.object({ t: z.number().int(), id: z.string().regex(/^[0-9a-f]{24}$/) });

/** Position after the last row of a page, ordered by (time, _id) descending. Opaque to clients. */
export function encodeCursor(t: Date, id: ObjectId): string {
  return Buffer.from(JSON.stringify({ t: t.getTime(), id: id.toHexString() })).toString("base64url");
}

export function decodeCursor(cursor: string): { t: Date; id: ObjectId } {
  try {
    const parsed = CursorSchema.parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
    return { t: new Date(parsed.t), id: new ObjectId(parsed.id) };
  } catch {
    throw new AppError("validation_failed", "The cursor is not valid.", 400);
  }
}

/** Rows strictly older than the cursor in (time, _id) order, so pages never repeat or skip a row. */
export function olderThan(field: string, cursor: { t: Date; id: ObjectId }) {
  return {
    $or: [{ [field]: { $lt: cursor.t } }, { [field]: cursor.t, _id: { $lt: cursor.id } }],
  };
}
