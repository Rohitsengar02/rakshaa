import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { HttpError, jsonError } from "@/lib/server/http";
import { findMainSession, getQr, OpenWAError } from "@/lib/server/openwa";

// GET /api/admin/whatsapp/qr — the current pairing QR (PNG data URL), or the status if there is none.
export async function GET(req: Request) {
  try {
    await requireAdmin(req);
    const session = await findMainSession();
    if (!session) throw new HttpError(404, "No WhatsApp session yet. Click Connect first.", "NO_SESSION");
    if (session.status !== "qr_ready") {
      return NextResponse.json({ qrCode: null, status: session.status });
    }
    try {
      return NextResponse.json(await getQr(session.id));
    } catch (e) {
      // The QR can expire or the session can move on between the two calls.
      if (e instanceof OpenWAError && e.status === 400) return NextResponse.json({ qrCode: null, status: session.status });
      throw e;
    }
  } catch (e) {
    return jsonError(e);
  }
}
