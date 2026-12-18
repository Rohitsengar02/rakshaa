import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { findMainSession, listOutgoingMessages, type StoredMessage } from "@/lib/server/openwa";

// GET /api/admin/overview — recent WhatsApp messages and SOS alerts for the admin panels.
// History comes from the WhatsApp gateway, which stores every message it sends.
function kindOf(body: string): "sos" | "otp" | "test" {
  if (body.includes("EMERGENCY SOS ALERT")) return "sos";
  if (body.includes("verification code")) return "otp";
  return "test";
}

function phoneOf(chatId: string): string {
  return chatId.split("@")[0] ?? chatId;
}

export async function GET(req: Request) {
  try {
    const admin = await requireAdmin(req);
    let session = null;
    try {
      session = await findMainSession();
    } catch {
      session = null;
    }
    if (!session) {
      return NextResponse.json({
        admin: { email: admin.email ?? null },
        dataAvailable: false,
        reason: "Connect WhatsApp to see message history and SOS alerts.",
        messages: [],
        emergencies: [],
        stats: null,
      });
    }

    const rows: StoredMessage[] = await listOutgoingMessages(session.id, 100);
    const messages = rows.map((m) => {
      const body = m.body ?? "";
      const kind = kindOf(body);
      const contact = body.match(/^Hi \*(.+?)\*,/m)?.[1] ?? null;
      const user = body.match(/\n\*(.+?)\*(?: \((.*?)\))? has triggered/);
      return {
        id: m.id,
        kind,
        status: m.status === "failed" ? "failed" : "sent",
        delivery: m.status ?? null,
        recipientPhone: phoneOf(m.chatId),
        recipientName: kind === "sos" ? contact : null,
        userName: kind === "sos" ? user?.[1] ?? null : kind === "otp" ? "Signup" : "Admin",
        // Never show signup codes in the admin panel.
        preview: kind === "otp" ? "Signup verification code" : body.slice(0, 300),
        error: m.status === "failed" ? "WhatsApp reported this message as failed" : null,
        createdAt: m.createdAt ?? (m.timestamp ? new Date(m.timestamp * 1000).toISOString() : null),
        _user: user,
        _body: body,
      };
    });

    // One SOS row per alert message (each trusted contact gets one).
    const emergencies = messages
      .filter((m) => m.kind === "sos")
      .slice(0, 30)
      .map((m) => {
        const coords = m._body.match(/query=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
        const address = m._body.match(/\*Address\*:\n([^\n]+)/)?.[1] ?? null;
        const ageMs = m.createdAt ? Date.now() - new Date(m.createdAt).getTime() : Infinity;
        return {
          id: m.id,
          userName: m._user?.[1] ?? "User",
          userPhone: m._user?.[2] ?? null,
          status: ageMs < 2 * 3600 * 1000 ? "active" : "past",
          address,
          latitude: coords ? Number(coords[1]) : null,
          longitude: coords ? Number(coords[2]) : null,
          startedAt: m.createdAt,
          whatsapp: { status: m.status, sent: m.status === "sent" ? 1 : 0, failed: m.status === "failed" ? 1 : 0 },
          recipient: m.recipientName ?? m.recipientPhone,
        };
      });

    const cleanMessages = messages.map(({ _user, _body, ...rest }) => {
      void _user;
      void _body;
      return rest;
    });
    const sosUsers = new Set(emergencies.map((e) => `${e.userName}|${e.userPhone ?? ""}`));

    return NextResponse.json({
      admin: { email: admin.email ?? null },
      dataAvailable: true,
      messages: cleanMessages,
      emergencies,
      stats: {
        users: sosUsers.size,
        activeEmergencies: emergencies.filter((e) => e.status === "active").length,
        messagesSent: cleanMessages.filter((m) => m.status === "sent").length,
        messagesFailed: cleanMessages.filter((m) => m.status === "failed").length,
      },
    });
  } catch (e) {
    return jsonError(e);
  }
}
