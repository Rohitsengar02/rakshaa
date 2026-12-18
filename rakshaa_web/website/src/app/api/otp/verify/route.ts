import { NextResponse } from "next/server";
import { HttpError, jsonError, readJson } from "@/lib/server/http";
import { checkChallenge } from "@/lib/server/otp";
import { normalizePhone } from "@/lib/server/phone";
import { rateLimit } from "@/lib/server/rate-limit";

// POST /api/otp/verify { phone, otp, challenge } — checks a code sent by /api/otp/send.
export async function POST(req: Request) {
  try {
    const body = await readJson<{ phone?: string; otp?: string; challenge?: string }>(req);
    const phone = normalizePhone(body.phone);
    const otp = String(body.otp ?? "").trim();
    if (!phone || !/^\d{6}$/.test(otp)) throw new HttpError(400, "Enter the 6-digit code");
    if (!body.challenge) throw new HttpError(400, "Request a new code and try again.", "OTP_EXPIRED");

    await rateLimit(`otp_verify_${phone}`, 5, 600, "Too many wrong attempts. Request a new code.");

    switch (checkChallenge(phone, otp, body.challenge)) {
      case "ok":
        return NextResponse.json({ verified: true });
      case "wrong":
        throw new HttpError(400, "Incorrect code. Please check your WhatsApp.", "OTP_INVALID");
      case "expired":
        throw new HttpError(400, "This code has expired. Request a new one.", "OTP_EXPIRED");
      default:
        throw new HttpError(400, "Request a new code and try again.", "OTP_EXPIRED");
    }
  } catch (e) {
    return jsonError(e);
  }
}
