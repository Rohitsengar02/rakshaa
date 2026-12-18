import { Timestamp } from "firebase-admin/firestore";
import { adminDb } from "./firebase-admin";
import { HttpError } from "./http";

/**
 * Fixed-window counter stored in Firestore (`rate_limits/{key}`), safe across serverless instances.
 * Throws 429 when `limit` hits are exceeded within `windowSeconds`.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number, message: string): Promise<void> {
  const ref = adminDb().collection("rate_limits").doc(key.replace(/\//g, "_").slice(0, 500));
  const now = Date.now();

  const allowed = await adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data() as { windowStart?: Timestamp; count?: number } | undefined;
    const windowStart = data?.windowStart?.toMillis() ?? 0;

    if (!data || now - windowStart >= windowSeconds * 1000) {
      tx.set(ref, { windowStart: Timestamp.fromMillis(now), count: 1, expiresAt: Timestamp.fromMillis(now + windowSeconds * 1000) });
      return true;
    }
    if ((data.count ?? 0) >= limit) return false;
    tx.update(ref, { count: (data.count ?? 0) + 1 });
    return true;
  });

  if (!allowed) throw new HttpError(429, message, "RATE_LIMITED");
}
