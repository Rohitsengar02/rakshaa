import { sql } from "./db";
import { HttpError } from "./http";

/**
 * Fixed-window counter in Postgres (`rate_limits`), safe across serverless instances.
 * Throws 429 once more than `limit` hits land within `windowSeconds`.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number, message: string): Promise<void> {
  const rows = (await sql()`
    INSERT INTO rate_limits (key, window_start, count)
    VALUES (${key.slice(0, 200)}, now(), 1)
    ON CONFLICT (key) DO UPDATE SET
      window_start = CASE WHEN rate_limits.window_start < now() - make_interval(secs => ${windowSeconds})
                          THEN now() ELSE rate_limits.window_start END,
      count = CASE WHEN rate_limits.window_start < now() - make_interval(secs => ${windowSeconds})
                   THEN 1 ELSE rate_limits.count + 1 END
    RETURNING count
  `) as { count: number }[];
  if ((rows[0]?.count ?? 0) > limit) throw new HttpError(429, message, "RATE_LIMITED");
}
