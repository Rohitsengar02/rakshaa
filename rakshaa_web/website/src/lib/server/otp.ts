import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

export const OTP_TTL_MS = 5 * 60 * 1000;

function secret(): string {
  return process.env.OTP_SECRET || process.env.OPENWA_API_KEY || "rakshaa-otp";
}

export function generateOtp(): string {
  return String(randomInt(100000, 1000000));
}

function sign(phone: string, otp: string, expires: number): string {
  return createHmac("sha256", secret()).update(`${phone}:${otp}:${expires}`).digest("hex");
}

/**
 * Stateless code check: the server hands the app a signed "challenge" with the code's expiry.
 * The code itself is never in it, and without OTP_SECRET the challenge can't be forged.
 */
export function makeChallenge(phone: string, otp: string): string {
  const expires = Date.now() + OTP_TTL_MS;
  return `v1.${expires}.${sign(phone, otp, expires)}`;
}

export type ChallengeResult = "ok" | "wrong" | "expired" | "invalid";

export function checkChallenge(phone: string, otp: string, challenge: string): ChallengeResult {
  const [version, expiresRaw, mac] = String(challenge).split(".");
  const expires = Number(expiresRaw);
  if (version !== "v1" || !Number.isFinite(expires) || !/^[0-9a-f]{64}$/.test(mac ?? "")) return "invalid";
  if (Date.now() > expires) return "expired";
  const a = Buffer.from(sign(phone, otp, expires), "hex");
  const b = Buffer.from(mac, "hex");
  return a.length === b.length && timingSafeEqual(a, b) ? "ok" : "wrong";
}
