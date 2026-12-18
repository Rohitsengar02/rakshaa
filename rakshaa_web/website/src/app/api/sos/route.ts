import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { sql } from "@/lib/server/db";
import { readOwnProfile } from "@/lib/server/firestore-user";
import { HttpError, jsonError, readJson } from "@/lib/server/http";
import { logMessage } from "@/lib/server/message-log";
import { OpenWAError, requireReadySession, sendText } from "@/lib/server/openwa";
import { normalizePhone } from "@/lib/server/phone";
import { rateLimit } from "@/lib/server/rate-limit";

export const maxDuration = 60;

const MAX_RECIPIENTS = 10;
const SOS_PER_HOUR = 10;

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

    // The user's saved contacts live in Firebase; read them with the user's own login.
    const profile = (await readOwnProfile(user)) ?? {};
    const userName = String(profile.fullName ?? profile.name ?? user.name ?? "A Rakshaa user").slice(0, 60);
    const userPhone = String(profile.mobileNumber ?? profile.phone ?? "").slice(0, 20);

    // Record (or refresh) the SOS in Neon first, so admins see it even if WhatsApp fails.
    // The WHERE clause refuses to touch another user's emergency with the same id.
    const existing = (await sql()`
      SELECT user_id, results FROM sos_events WHERE emergency_id = ${emergencyId}
    `) as { user_id: string; results: RecipientResult[] }[];
    if (existing[0] && existing[0].user_id !== user.uid) {
      throw new HttpError(403, "This emergency belongs to another user");
    }
    const isNew = !existing[0];
    if (isNew) {
      await rateLimit(`sos_${user.uid}`, SOS_PER_HOUR, 3600, "Too many SOS alerts in the last hour. Please call 112 directly.");
    }
    await sql()`
      INSERT INTO sos_events (emergency_id, user_id, user_name, user_phone, latitude, longitude, address, whatsapp_status)
      VALUES (${emergencyId}, ${user.uid}, ${userName}, ${userPhone}, ${lat}, ${lng}, ${address || null}, 'sending')
      ON CONFLICT (emergency_id) DO UPDATE SET
        latitude = COALESCE(EXCLUDED.latitude, sos_events.latitude),
        longitude = COALESCE(EXCLUDED.longitude, sos_events.longitude),
        address = COALESCE(EXCLUDED.address, sos_events.address),
        updated_at = now()
      WHERE sos_events.user_id = ${user.uid}
    `;

    // Results from an earlier call for this emergency (a retry after a dropped connection,
    // or after the admin reconnected WhatsApp).
    const previous = existing[0]?.results ?? [];
    const alreadySent = new Set(previous.filter((r) => r.status === "sent").map((r) => r.phone));

    const recipients = collectRecipients(profile);
    if (recipients.length === 0) {
      await sql()`UPDATE sos_events SET whatsapp_status = 'no_contacts', updated_at = now() WHERE emergency_id = ${emergencyId}`;
      throw new HttpError(400, "No trusted contacts with WhatsApp alerts are saved for this account", "NO_CONTACTS");
    }

    const pending = recipients.filter((r) => !alreadySent.has(r.phone));
    if (pending.length === 0) {
      return NextResponse.json({ emergencyId, alreadyDispatched: true, sent: alreadySent.size, failed: 0, results: previous });
    }

    let session;
    try {
      session = await requireReadySession();
    } catch (e) {
      if (e instanceof OpenWAError) {
        await sql()`UPDATE sos_events SET whatsapp_status = 'not_connected', updated_at = now() WHERE emergency_id = ${emergencyId}`;
      }
      throw e;
    }

    const fresh = await Promise.all(
      pending.map(async (r): Promise<RecipientResult> => {
        const text = buildMessage({ contactName: r.name, userName, userPhone, lat, lng, address });
        try {
          const res = await sendText(session.id, r.phone, text, `sos:${user.uid}:${emergencyId}:${r.phone}`);
          await logMessage({ kind: "sos", status: "sent", recipientPhone: r.phone, recipientName: r.name, userId: user.uid, userName, emergencyId, preview: text.slice(0, 160), messageId: res.messageId });
          return { ...r, status: "sent", messageId: res.messageId };
        } catch (e) {
          const error = e instanceof Error ? e.message : String(e);
          await logMessage({ kind: "sos", status: "failed", recipientPhone: r.phone, recipientName: r.name, userId: user.uid, userName, emergencyId, preview: text.slice(0, 160), error });
          return { ...r, status: "failed", error };
        }
      }),
    );

    const freshPhones = new Set(fresh.map((r) => r.phone));
    const results = [...previous.filter((r) => !freshPhones.has(r.phone)), ...fresh];
    const sent = results.filter((r) => r.status === "sent").length;
    const failed = results.filter((r) => r.status === "failed").length;
    const status = failed === 0 ? "sent" : sent > 0 ? "partial" : "failed";

    await sql()`
      UPDATE sos_events
      SET results = ${JSON.stringify(results)}::jsonb, sent = ${sent}, failed = ${failed}, whatsapp_status = ${status}, updated_at = now()
      WHERE emergency_id = ${emergencyId}
    `;

    return NextResponse.json({ emergencyId, sent, failed, results }, { status: sent > 0 ? 200 : 502 });
  } catch (e) {
    return jsonError(e);
  }
}
