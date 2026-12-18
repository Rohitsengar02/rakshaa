import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { adminDb, firebaseAdminConfigured } from "./firebase-admin";
import { HttpError } from "./http";

// Firebase ID tokens are signed by Google; verifying them needs only the public keys,
// not a service account. https://firebase.google.com/docs/auth/admin/verify-id-tokens
const FIREBASE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"),
);

// The super-admin UID that firestore.rules and the admin login page already trust.
const DEFAULT_ADMIN_UIDS = ["5mKPPive8qTS7ZdqOLQBjk596N03"];
const DEFAULT_ADMIN_EMAILS = ["rohitsengar02@gmail.com"];

export interface AuthUser {
  uid: string;
  email?: string;
  name?: string;
}

function firebaseProjectId(): string {
  return (process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "rakshha-16").trim();
}

function listEnv(name: string, fallback: string[]): string[] {
  const values = process.env[name]?.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return values && values.length ? values : fallback.map((v) => v.toLowerCase());
}

function bearerToken(req: Request): string {
  const header = req.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new HttpError(401, "Missing Authorization: Bearer <Firebase ID token>");
  return match[1].trim();
}

/** Verifies the caller's Firebase ID token (a signed-in app or admin-panel user). */
export async function requireUser(req: Request): Promise<AuthUser> {
  const token = bearerToken(req);
  const projectId = firebaseProjectId();
  let payload: JWTPayload & { email?: string; name?: string };
  try {
    ({ payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
      algorithms: ["RS256"],
    }));
  } catch {
    throw new HttpError(401, "Invalid or expired session. Please sign in again.");
  }
  if (!payload.sub) throw new HttpError(401, "Invalid session token");
  return { uid: payload.sub, email: payload.email?.toLowerCase(), name: payload.name };
}

/**
 * Verifies the caller is a Rakshaa admin: an allowed UID (ADMIN_UIDS), an allowed email
 * (ADMIN_EMAILS, default rohitsengar02@gmail.com), or a doc in the Firestore `admins` collection.
 */
export async function requireAdmin(req: Request): Promise<AuthUser> {
  const user = await requireUser(req);
  if (listEnv("ADMIN_UIDS", DEFAULT_ADMIN_UIDS).includes(user.uid.toLowerCase())) return user;
  if (user.email && listEnv("ADMIN_EMAILS", DEFAULT_ADMIN_EMAILS).includes(user.email)) return user;
  if (firebaseAdminConfigured()) {
    const doc = await adminDb().collection("admins").doc(user.uid).get();
    if (doc.exists) return user;
  }
  throw new HttpError(403, "Admin access required");
}
