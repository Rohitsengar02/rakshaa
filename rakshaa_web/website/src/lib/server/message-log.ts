import { FieldValue } from "firebase-admin/firestore";
import { adminDb, firebaseAdminConfigured } from "./firebase-admin";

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

/** Writes to `whatsapp_messages`, which the admin WhatsApp Center lists. Never throws. */
export async function logMessage(entry: MessageLogEntry): Promise<void> {
  if (!firebaseAdminConfigured()) return; // logging needs Firestore access; skip until it's set up
  try {
    const clean = Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== undefined));
    await adminDb().collection("whatsapp_messages").add({ ...clean, createdAt: FieldValue.serverTimestamp() });
  } catch (e) {
    console.error("[whatsapp] failed to write message log", e);
  }
}
