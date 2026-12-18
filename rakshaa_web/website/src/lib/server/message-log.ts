import { dbConfigured, sql } from "./db";

export type MessageKind = "sos" | "otp" | "test";

export interface MessageLogEntry {
  kind: MessageKind;
  status: "sent" | "failed";
  recipientPhone: string;
  recipientName?: string;
  userId?: string;
  userName?: string;
  emergencyId?: string;
  preview: string;
  messageId?: string;
  error?: string;
}

/** Writes to `whatsapp_messages`, which the admin panels list. Never throws. */
export async function logMessage(e: MessageLogEntry): Promise<void> {
  if (!dbConfigured()) return;
  try {
    await sql()`
      INSERT INTO whatsapp_messages
        (kind, status, recipient_phone, recipient_name, user_id, user_name, emergency_id, preview, message_id, error)
      VALUES
        (${e.kind}, ${e.status}, ${e.recipientPhone}, ${e.recipientName ?? null}, ${e.userId ?? null},
         ${e.userName ?? null}, ${e.emergencyId ?? null}, ${e.preview.slice(0, 500)}, ${e.messageId ?? null},
         ${e.error?.slice(0, 500) ?? null})
    `;
  } catch (err) {
    console.error("[whatsapp] failed to write message log", err);
  }
}
