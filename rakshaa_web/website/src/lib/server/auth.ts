import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth, adminDb } from "./firebase-admin";
import { HttpError } from "./http";

// The super-admin UID that firestore.rules and the admin login page already trust.
const DEFAULT_ADMIN_UIDS = ["5mKPPive8qTS7ZdqOLQBjk596N03"];

function adminUids(): string[] {
  const fromEnv = process.env.ADMIN_UIDS?.split(",").map((s) => s.trim()).filter(Boolean);
  return fromEnv && fromEnv.length ? fromEnv : DEFAULT_ADMIN_UIDS;
}

function bearerToken(req: Request): string {
  const header = req.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new HttpError(401, "Missing Authorization: Bearer <Firebase ID token>");
  return match[1].trim();
}

/** Verifies the caller's Firebase ID token (a signed-in app user). */
export async function requireUser(req: Request): Promise<DecodedIdToken> {
  const token = bearerToken(req);
  const auth = adminAuth(); // throws a clear 503 when the server isn't configured
  try {
    return await auth.verifyIdToken(token);
  } catch {
    throw new HttpError(401, "Invalid or expired session. Please sign in again.");
  }
}

/** Verifies the caller is a Rakshaa admin (known UID or a doc in the `admins` collection). */
export async function requireAdmin(req: Request): Promise<DecodedIdToken> {
  const user = await requireUser(req);
  if (adminUids().includes(user.uid)) return user;
  const doc = await adminDb().collection("admins").doc(user.uid).get();
  if (doc.exists) return user;
  throw new HttpError(403, "Admin access required");
}
