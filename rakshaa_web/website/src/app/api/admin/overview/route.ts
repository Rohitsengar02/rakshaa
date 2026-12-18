import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { dbConfigured, sql } from "@/lib/server/db";
import { jsonError } from "@/lib/server/http";

function iso(v: unknown): string | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// GET /api/admin/overview — recent WhatsApp messages and SOS alerts (from Neon) for the admin panels.
export async function GET(req: Request) {
  try {
    const admin = await requireAdmin(req);
    if (!dbConfigured()) {
      return NextResponse.json({
        admin: { email: admin.email ?? null },
        dataAvailable: false,
        reason: "Add DATABASE_URL (Neon) on the server to show message history and SOS alerts.",
        messages: [],
        emergencies: [],
        stats: null,
      });
    }

    const db = sql();
    const [messageRows, sosRows, statRows] = await Promise.all([
      db`SELECT id, kind, status, recipient_phone, recipient_name, user_name, emergency_id, preview, error, created_at
         FROM whatsapp_messages ORDER BY created_at DESC LIMIT 50`,
      db`SELECT emergency_id, user_name, user_phone, latitude, longitude, address, whatsapp_status, sent, failed, created_at
         FROM sos_events ORDER BY created_at DESC LIMIT 30`,
      db`SELECT
           (SELECT count(DISTINCT user_id) FROM sos_events) AS users,
           (SELECT count(*) FROM sos_events WHERE created_at > now() - interval '24 hours') AS sos_today,
           (SELECT count(*) FROM whatsapp_messages WHERE status = 'sent') AS sent,
           (SELECT count(*) FROM whatsapp_messages WHERE status = 'failed') AS failed`,
    ]);

    const messages = (messageRows as Record<string, unknown>[]).map((m) => ({
      id: String(m.id),
      kind: m.kind,
      status: m.status,
      recipientPhone: m.recipient_phone,
      recipientName: m.recipient_name,
      userName: m.user_name,
      emergencyId: m.emergency_id,
      preview: m.preview ?? "",
      error: m.error,
      createdAt: iso(m.created_at),
    }));

    const emergencies = (sosRows as Record<string, unknown>[]).map((e) => ({
      id: e.emergency_id,
      userName: e.user_name,
      userPhone: e.user_phone,
      // Recent (last 2 hours) alerts are shown as active; the app tracks the exact end time.
      status: Date.now() - new Date(String(e.created_at)).getTime() < 2 * 3600 * 1000 ? "active" : "past",
      address: e.address,
      latitude: e.latitude,
      longitude: e.longitude,
      startedAt: iso(e.created_at),
      whatsapp: { status: e.whatsapp_status, sent: e.sent ?? 0, failed: e.failed ?? 0 },
    }));

    const s = (statRows as Record<string, unknown>[])[0] ?? {};
    return NextResponse.json({
      admin: { email: admin.email ?? null },
      dataAvailable: true,
      messages,
      emergencies,
      stats: {
        users: Number(s.users ?? 0),
        activeEmergencies: Number(s.sos_today ?? 0),
        messagesSent: Number(s.sent ?? 0),
        messagesFailed: Number(s.failed ?? 0),
      },
    });
  } catch (e) {
    return jsonError(e);
  }
}
