// Server-only Firebase Admin SDK setup. Never import this file from a client component.
import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { HttpError } from "./http";

/**
 * Credentials come from env vars only (never committed):
 *  - FIREBASE_SERVICE_ACCOUNT_JSON: the full service-account JSON, raw or base64-encoded, OR
 *  - FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY
 */
export function firebaseAdminConfigured(): boolean {
  return Boolean(
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
      (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY),
  );
}

function loadCredential() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (raw) {
    const json = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    const parsed = JSON.parse(json) as { project_id: string; client_email: string; private_key: string };
    return cert({
      projectId: parsed.project_id,
      clientEmail: parsed.client_email,
      privateKey: parsed.private_key,
    });
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (projectId && clientEmail && privateKey) {
    return cert({ projectId, clientEmail, privateKey });
  }

  throw new HttpError(
    503,
    "Server setup incomplete: Firebase Admin credentials are missing (FIREBASE_SERVICE_ACCOUNT_JSON).",
    "FIREBASE_ADMIN_NOT_CONFIGURED",
  );
}

let app: App | undefined;

function adminApp(): App {
  if (app) return app;
  app = getApps().find((a) => a.name === "rakshaa-admin") ?? initializeApp({ credential: loadCredential() }, "rakshaa-admin");
  return app;
}

export function adminAuth(): Auth {
  return getAuth(adminApp());
}

let db: Firestore | undefined;

export function adminDb(): Firestore {
  if (db) return db;
  db = getFirestore(adminApp());
  db.settings({ ignoreUndefinedProperties: true });
  return db;
}
