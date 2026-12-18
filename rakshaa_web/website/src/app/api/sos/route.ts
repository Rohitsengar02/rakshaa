import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { readOwnProfile } from "@/lib/server/firestore-user";
import { HttpError, jsonError, readJson } from "@/lib/server/http";
import { logMessage } from "@/lib/server/message-log";
import { OpenWAError, requireReadySession, sendText } from "@/lib/server/openwa";
import { normalizePhone } from "@/lib/server/phone";
import { rateLimit } from "@/lib/server/rate-limit";

export const maxDuration = 60;

const MAX_RECIPIENTS = 10;

interface SosBody {
  emergencyId?: string;
  latitude?: number;
  longitude?: number;
  address?: string;
}

interface Recipient {
  name: string;
  phone: string;
}

interface RecipientResult extends Recipient {
  status: "sent" | "failed";
  error?: string;
  messageId?: string;
}

function collectRecipients(user: Record<string, unknown>): Recipient[] {
  const out = new Map<string, Recipient>();
  const add = (c: unknown, fallbackName: string) => {
    if (!c || typeof c !== "object") return;
    const contact = c as Record<string, unknown>;
    if (contact.hasWhatsApp === false) return;
    const phone = normalizePhone(contact.phone ?? contact.mobile);
    if (!phone || out.has(phone)) return;
    const name = typeof contact.name === "string" && contact.name.trim() ? contact.name.trim() : fallbackName;
    out.set(phone, { name: name.slice(0, 60), phone });
  };
  add(user.priorityContact, "Priority Contact");
  if (Array.isArray(user.trustedContacts)) user.trustedContacts.forEach((c) => add(c, "Trusted Contact"));
  return [...out.values()].slice(0, MAX_RECIPIENTS);
}

function buildMessage(opts: { contactName: string; userName: string; userPhone: string; lat: number | null; lng: number | null; address: string }) {
  const hasCoords = opts.lat !== null && opts.lng !== null;
  const mapLink = hasCoords ? `https://www.google.com/maps/search/?api=1&query=${opts.lat},${opts.lng}` : "Location not available yet";
  const time = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date());

  return (
    `🚨 *EMERGENCY SOS ALERT* 🚨\n\n` +
    `Hi *${opts.contactName}*,\n` +
    `*${opts.userName}*${opts.userPhone ? ` (${opts.userPhone})` : ""} has triggered an Emergency SOS alert on Rakshaa and needs immediate help!\n\n` +
    `📍 *Address*:\n${opts.address || "Locating via GPS..."}\n\n` +
    (hasCoords ? `🌐 *Coordinates*: ${opts.lat}, ${opts.lng}\n` : "") +
    `🗺️ *Live location*:\n${mapLink}\n\n` +
    `⏰ *Time*: ${time} IST\n\n` +
    `⚠️ *Please check on them or call emergency services (112) immediately!*`
  );
}

function coord(v: unknown, max: number): number | null {
  return typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max && v !== 0 ? v : null;
}

// POST /api/sos — called by the app when the SOS button is pressed. Sends one WhatsApp
// alert per trusted contact from the admin-linked WhatsApp. Safe to call again for the
// same emergencyId: contacts already alerted are not messaged twice.
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const body = await readJson<SosBody>(req);

    const emergencyId = String(body.emergencyId ?? "");
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(emergencyId)) throw new HttpError(400, "emergencyId is required");

    const lat = coord(body.latitude, 90);
    const lng = coord(body.longitude, 180);
    const address = typeof body.address === "string" ? body.address.trim().slice(0, 300) : "";

    await rateLimit(`sos_${user.uid}`, 30, 3600, "Too many SOS alerts in the last hour. Please call 112 directly.");

    // The user's saved contacts live in Firebase; read them with the user's own login.
    const profile = (await readOwnProfile(user)) ?? {};
    const recipients = collectRecipients(profile);
    if (recipients.length === 0) {
      throw new HttpError(400, "No trusted contacts with WhatsApp alerts are saved for this account", "NO_CONTACTS");
    }

    const userName = String(profile.fullName ?? profile.name ?? user.name ?? "A Rakshaa user").slice(0, 60);
    const userPhone = String(profile.mobileNumber ?? profile.phone ?? "").slice(0, 20);
    const session = await requireReadySession();

    // Each contact gets one message per emergency: the gateway's Idempotency-Key replays the first
    // result when the app retries, instead of sending again.
    const results = await Promise.all(
      recipients.map(async (r): Promise<RecipientResult> => {
        const text = buildMessage({ contactName: r.name, userName, userPhone, lat, lng, address });
        try {
          const res = await sendText(session.id, r.phone, text, `sos:${user.uid}:${emergencyId}:${r.phone}`);
          return { ...r, status: "sent", messageId: res.messageId };
        } catch (e) {
          // A retry for the same emergency: this contact already got (or is getting) the alert.
          if (e instanceof OpenWAError && (e.code === "IDEMPOTENCY_KEY_REUSED" || e.code === "IDEMPOTENCY_KEY_IN_PROGRESS")) {
            return { ...r, status: "sent" };
          }
          const error = e instanceof Error ? e.message : String(e);
          await logMessage({ kind: "sos", status: "failed", recipientPhone: r.phone, recipientName: r.name, userId: user.uid, userName, emergencyId, preview: text.slice(0, 160), error });
          return { ...r, status: "failed", error };
        }
      }),
    );

    const sent = results.filter((r) => r.status === "sent").length;
    const failed = results.length - sent;
    return NextResponse.json({ emergencyId, sent, failed, results }, { status: sent > 0 ? 200 : 502 });
  } catch (e) {
    return jsonError(e);
  }
}
