import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { connectMainSession } from "@/lib/server/openwa";

export const maxDuration = 60;

// POST /api/admin/whatsapp/connect — create/start the admin session so a QR code is generated.
export async function POST(req: Request) {
  try {
    await requireAdmin(req);
    const session = await connectMainSession();
    return NextResponse.json({ session });
  } catch (e) {
    return jsonError(e);
  }
}
