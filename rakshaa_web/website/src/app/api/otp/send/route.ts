import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { sql } from "@/lib/server/db";
import { clientIp, HttpError, jsonError, readJson } from "@/lib/server/http";
import { logMessage } from "@/lib/server/message-log";
import { requireReadySession, sendText } from "@/lib/server/openwa";
import { generateOtp, hashOtp, OTP_TTL_MS } from "@/lib/server/otp";
import { normalizePhone } from "@/lib/server/phone";
import { rateLimit } from "@/lib/server/rate-limit";

export const maxDuration = 30;

// POST /api/otp/send { phone } — sends a 6-digit signup code from the admin WhatsApp.
// The code is generated and checked on the server; only its keyed hash is stored.
export async function POST(req: Request) {
  try {
    const body = await readJson<{ phone?: string }>(req);
    const phone = normalizePhone(body.phone);
    if (!phone) throw new HttpError(400, "Enter a valid mobile number");

    const ipKey = createHash("sha256").update(clientIp(req)).digest("hex").slice(0, 32);
    await rateLimit(`otp_cooldown_${phone}`, 1, 60, "Please wait a minute before requesting another code.");
    await rateLimit(`otp_phone_${phone}`, 5, 3600, "Too many codes requested for this number. Try again in an hour.");
    await rateLimit(`otp_ip_${ipKey}`, 15, 3600, "Too many codes requested. Try again later.");

    const session = await requireReadySession();
    const otp = generateOtp();
    const text = `Welcome to Rakshaa! Your verification code is *${otp}*.\n\nIt expires in 5 minutes. Do not share this code with anyone.`;

    try {
      await sendText(session.id, phone, text);
    } catch (e) {
      await logMessage({ kind: "otp", status: "failed", recipientPhone: phone, preview: "Signup verification code", error: e instanceof Error ? e.message : String(e) });
      throw e;
    }

    const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();
    await sql()`
      INSERT INTO otps (phone, hash, attempts, expires_at, created_at)
      VALUES (${phone}, ${hashOtp(phone, otp)}, 0, ${expiresAt}, now())
      ON CONFLICT (phone) DO UPDATE SET hash = EXCLUDED.hash, attempts = 0, expires_at = EXCLUDED.expires_at, created_at = now()
    `;
    await logMessage({ kind: "otp", status: "sent", recipientPhone: phone, preview: "Signup verification code" });

    return NextResponse.json({ ok: true, expiresInSeconds: OTP_TTL_MS / 1000 });
  } catch (e) {
    return jsonError(e);
  }
}
