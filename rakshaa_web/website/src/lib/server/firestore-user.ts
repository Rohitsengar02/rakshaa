// Reads a signed-in user's own Firestore profile with *their* ID token (Firestore REST API).
// The project's security rules let each user read users/{their uid}, so no service account is needed.
import { firebaseProjectId, type AuthUser } from "./auth";
import { HttpError } from "./http";

type FirestoreValue = {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  nullValue?: null;
  timestampValue?: string;
  mapValue?: { fields?: Record<string, FirestoreValue> };
  arrayValue?: { values?: FirestoreValue[] };
};

function decode(v: FirestoreValue | undefined): unknown {
  if (!v) return undefined;
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.integerValue !== undefined) return Number(v.integerValue);
  if (v.doubleValue !== undefined) return v.doubleValue;
  if (v.booleanValue !== undefined) return v.booleanValue;
  if (v.timestampValue !== undefined) return v.timestampValue;
  if (v.mapValue) return decodeFields(v.mapValue.fields);
  if (v.arrayValue) return (v.arrayValue.values ?? []).map(decode);
  return null;
}

function decodeFields(fields: Record<string, FirestoreValue> | undefined): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields ?? {}).map(([k, v]) => [k, decode(v)]));
}

/** Returns the user's `users/{uid}` document as a plain object, or null when it doesn't exist. */
export async function readOwnProfile(user: AuthUser): Promise<Record<string, unknown> | null> {
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseProjectId()}/databases/(default)/documents/users/${encodeURIComponent(user.uid)}`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${user.token}` },
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
  } catch {
    throw new HttpError(502, "Couldn't reach Firebase to read your contacts. Please try again.", "FIRESTORE_UNREACHABLE");
  }
  if (res.status === 404) return null;
  if (!res.ok) {
    console.error("[firestore] profile read failed", res.status, await res.text().catch(() => ""));
    throw new HttpError(502, "Couldn't read your saved contacts from Firebase.", "FIRESTORE_READ_FAILED");
  }
  const doc = (await res.json()) as { fields?: Record<string, FirestoreValue> };
  return decodeFields(doc.fields);
}
