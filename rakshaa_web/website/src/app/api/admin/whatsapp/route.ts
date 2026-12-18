import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { firebaseAdminConfigured } from "@/lib/server/firebase-admin";
import { jsonError } from "@/lib/server/http";
import { findMainSession, gatewayHealthy, openwaConfig } from "@/lib/server/openwa";

function configStatus() {
  const { url, apiKey, sessionName } = openwaConfig();
  let host: string | null = null;
  try {
    host = url ? new URL(url).host : null;
  } catch {
    host = "invalid URL";
  }
  return {
    openwaUrl: { present: Boolean(url), host },
    openwaApiKey: { present: Boolean(apiKey), last4: apiKey ? apiKey.slice(-4) : null },
    sessionName,
    firebaseAdmin: { present: firebaseAdminConfigured() },
  };
}

// GET /api/admin/whatsapp — config checklist, gateway health and the admin WhatsApp session.
export async function GET(req: Request) {
  if (!firebaseAdminConfigured()) {
    // Can't verify the caller without Firebase Admin, so only report which settings are missing.
    return NextResponse.json(
      { error: "Firebase Admin credentials are missing on the server", code: "FIREBASE_ADMIN_NOT_CONFIGURED", config: configStatus() },
      { status: 503 },
    );
  }
  try {
    await requireAdmin(req);
    const config = configStatus();
    const configured = config.openwaUrl.present && config.openwaApiKey.present;
    const reachable = configured ? await gatewayHealthy() : false;

    let session = null;
    let sessionError: string | null = null;
    if (reachable) {
      try {
        session = await findMainSession();
      } catch (e) {
        sessionError = e instanceof Error ? e.message : "Could not read the session";
      }
    }
    return NextResponse.json({ config, gateway: { configured, reachable }, session, sessionError });
  } catch (e) {
    return jsonError(e);
  }
}
