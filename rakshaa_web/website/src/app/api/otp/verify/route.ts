import { NextResponse } from "next/server";
import { FieldValue, type Timestamp } from "firebase-admin/firestore";
import { adminDb } from "@/lib/server/firebase-admin";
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

    const ref = adminDb().collection("otps").doc(phone);
    const result = await adminDb().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return "missing" as const;
      const data = snap.data() as { hash?: string; attempts?: number; expiresAt?: Timestamp };
      if (!data.hash || (data.expiresAt?.toMillis() ?? 0) < Date.now()) {
        tx.delete(ref);
        return "expired" as const;
      }
      if ((data.attempts ?? 0) >= OTP_MAX_ATTEMPTS) {
        tx.delete(ref);
        return "locked" as const;
      }
      if (otpMatches(phone, otp, data.hash)) {
        tx.delete(ref);
        return "ok" as const;
      }
      tx.update(ref, { attempts: FieldValue.increment(1) });
      return "wrong" as const;
    });

    switch (result) {
      case "ok":
        return NextResponse.json({ verified: true });
      case "wrong":
        throw new HttpError(400, "Incorrect code. Please check your WhatsApp.", "OTP_INVALID");
      case "locked":
        throw new HttpError(429, "Too many wrong attempts. Request a new code.", "OTP_LOCKED");
      default:
        throw new HttpError(400, "This code has expired. Request a new one.", "OTP_EXPIRED");
    }
  } catch (e) {
    return jsonError(e);
  }
}
