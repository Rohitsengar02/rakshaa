import { HttpError } from "./http";

// In-memory fixed-window limiter. It counts per server instance, so it is a speed bump rather
// than a hard guarantee; the WhatsApp gateway's own send pacing is the backstop.
const windows = new Map<string, { start: number; count: number }>();

export async function rateLimit(key: string, limit: number, windowSeconds: number, message: string): Promise<void> {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start >= windowSeconds * 1000) {
    windows.set(key, { start: now, count: 1 });
  } else if (++w.count > limit) {
    throw new HttpError(429, message, "RATE_LIMITED");
  }
  if (windows.size > 5000) {
    for (const [k, v] of windows) if (now - v.start > 3600_000) windows.delete(k);
  }
}
