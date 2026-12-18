import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { HttpError, jsonError, readJson } from "@/lib/server/http";
import { logMessage } from "@/lib/server/message-log";
import { requireReadySession, sendText } from "@/lib/server/openwa";
import { normalizePhone } from "@/lib/server/phone";

export const maxDuration = 30;

// POST /api/admin/whatsapp/test { phone, text? } — send a test message from the admin WhatsApp.
export async function POST(req: Request) {
  try {
    const admin = await requireAdmin(req);
    const body = await readJson<{ phone?: string; text?: string }>(req);
    const phone = normalizePhone(body.phone);
    if (!phone) throw new HttpError(400, "Enter a valid phone number with country code (10-digit numbers default to +91)");
    const text = (body.text?.trim() || "✅ Test message from the Rakshaa admin panel. WhatsApp alerts are working.").slice(0, 4000);

    const session = await requireReadySession();
    try {
      const result = await sendText(session.id, phone, text);
      await logMessage({ kind: "test", status: "sent", recipientPhone: phone, userId: admin.uid, userName: admin.email ?? "Admin", preview: text.slice(0, 160), messageId: result.messageId });
      return NextResponse.json({ ok: true, messageId: result.messageId });
    } catch (e) {
      await logMessage({ kind: "test", status: "failed", recipientPhone: phone, userId: admin.uid, userName: admin.email ?? "Admin", preview: text.slice(0, 160), error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  } catch (e) {
    return jsonError(e);
  }
}
