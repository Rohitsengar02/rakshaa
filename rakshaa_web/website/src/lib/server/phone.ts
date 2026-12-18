/**
 * Normalises a phone number to digits with country code, defaulting to India (+91),
 * matching the app's previous behaviour. Returns "" when the input can't be a phone number.
 */
export function normalizePhone(raw: unknown): string {
  if (typeof raw !== "string" && typeof raw !== "number") return "";
  let digits = String(raw).replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) digits = `91${digits}`;
  else if (digits.length === 11 && digits.startsWith("0")) digits = `91${digits.slice(1)}`;
  if (digits.length < 11 || digits.length > 15) return "";
  return digits;
}

export function maskPhone(phone: string): string {
  if (phone.length <= 4) return phone;
  return `${"•".repeat(Math.max(0, phone.length - 4))}${phone.slice(-4)}`;
}
