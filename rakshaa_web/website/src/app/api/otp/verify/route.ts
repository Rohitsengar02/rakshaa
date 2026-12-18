import { NextResponse } from "next/server";
import { sql } from "@/lib/server/db";
import { HttpError, jsonError, readJson } from "@/lib/server/http";
import { OTP_MAX_ATTEMPTS, otpMatches } from "@/lib/server/otp";
import { normalizePhone } from "@/lib/server/phone";

// POST /api/otp/verify { phone, otp } — checks a code sent by /api/otp/send.
export async function POST(req: Request) {
  try {
    const body = await readJson<{ phone?: string; otp?: string }>(req);
    const phone = normalizePhone(body.phone);
    const otp = String(body.otp ?? "").trim();
    if (!phone || !/^\d{6}$/.test(otp)) throw new HttpError(400, "Enter the 6-digit code");

    // Count this attempt atomically; only live codes with attempts left are returned.
    const rows = (await sql()`
      UPDATE otps SET attempts = attempts + 1
      WHERE phone = ${phone} AND expires_at > now() AND attempts < ${OTP_MAX_ATTEMPTS}
      RETURNING hash
    `) as { hash: string }[];

    if (rows.length === 0) {
      const existing = (await sql()`SELECT attempts, expires_at > now() AS live FROM otps WHERE phone = ${phone}`) as {
        attempts: number;
        live: boolean;
      }[];
      await sql()`DELETE FROM otps WHERE phone = ${phone}`;
      if (existing[0]?.live && existing[0].attempts >= OTP_MAX_ATTEMPTS) {
        throw new HttpError(429, "Too many wrong attempts. Request a new code.", "OTP_LOCKED");
      }
      throw new HttpError(400, "This code has expired. Request a new one.", "OTP_EXPIRED");
    }

    if (!otpMatches(phone, otp, rows[0].hash)) {
      throw new HttpError(400, "Incorrect code. Please check your WhatsApp.", "OTP_INVALID");
    }

    await sql()`DELETE FROM otps WHERE phone = ${phone}`;
    return NextResponse.json({ verified: true });
  } catch (e) {
    return jsonError(e);
  }
}
