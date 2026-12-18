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

/**
 * Sent messages are stored by the WhatsApp gateway itself (the admin panels read them from there),
 * so only failures are written to the server log.
 */
export async function logMessage(e: MessageLogEntry): Promise<void> {
  if (e.status === "failed") {
    console.warn(`[whatsapp] ${e.kind} to ${e.recipientPhone} failed: ${e.error ?? "unknown error"}`);
  }
}
