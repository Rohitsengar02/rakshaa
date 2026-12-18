import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

export const OTP_TTL_MS = 5 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;

function pepper(): string {
  // Any long random string. Falls back to the gateway key so hashes are never unkeyed.
  return process.env.OTP_SECRET || process.env.OPENWA_API_KEY || "rakshaa-otp";
}

export function generateOtp(): string {
  return String(randomInt(100000, 1000000));
}

export function hashOtp(phone: string, otp: string): string {
  return createHmac("sha256", pepper()).update(`${phone}:${otp}`).digest("hex");
}

export function otpMatches(phone: string, otp: string, expectedHash: string): boolean {
  const a = Buffer.from(hashOtp(phone, otp), "hex");
  const b = Buffer.from(expectedHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
