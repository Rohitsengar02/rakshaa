import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { disconnectMainSession } from "@/lib/server/openwa";

export const maxDuration = 60;

// POST /api/admin/whatsapp/logout — unlink the admin WhatsApp from the gateway.
export async function POST(req: Request) {
  try {
    await requireAdmin(req);
    await disconnectMainSession();
    return NextResponse.json({ ok: true });
  } catch (e) {
    return jsonError(e);
  }
}
