/** A problem the caller can fix. Returned to Claude as a tool error with this message. */
export class ToolError extends Error {}

/** Postgres unique-constraint violation. Drizzle wraps the driver error, so the code can be on `cause`. */
export function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === "object" && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    if ((e as { code?: string }).code === "23505") return true;
  }
  return false;
}
