import { NextResponse } from "next/server";
import type { Timestamp } from "firebase-admin/firestore";
import { requireAdmin } from "@/lib/server/auth";
import { adminDb, firebaseAdminConfigured } from "@/lib/server/firebase-admin";
import { jsonError } from "@/lib/server/http";

function iso(v: unknown): string | null {
  const ts = v as Timestamp | undefined;
  return ts && typeof ts.toDate === "function" ? ts.toDate().toISOString() : null;
}

// GET /api/admin/overview — recent WhatsApp messages and SOS alerts for the in-app admin panel.
export async function GET(req: Request) {
  try {
    const admin = await requireAdmin(req);
    if (!firebaseAdminConfigured()) {
      return NextResponse.json({
        admin: { email: admin.email ?? null },
        dataAvailable: false,
        reason: "Add FIREBASE_SERVICE_ACCOUNT_JSON on the server to show message history and SOS alerts.",
        messages: [],
        emergencies: [],
        stats: null,
      });
    }

    const db = adminDb();
    const [messagesSnap, emergenciesSnap, usersCount] = await Promise.all([
      db.collection("whatsapp_messages").orderBy("createdAt", "desc").limit(50).get(),
      db.collection("emergencies").orderBy("startedAt", "desc").limit(30).get(),
      db.collection("users").count().get(),
    ]);

    const messages = messagesSnap.docs.map((d) => {
      const m = d.data();
      return {
        id: d.id,
        kind: m.kind ?? null,
        status: m.status ?? null,
        recipientPhone: m.recipientPhone ?? null,
        recipientName: m.recipientName ?? null,
        userName: m.userName ?? null,
        preview: m.preview ?? "",
        error: m.error ?? null,
        createdAt: iso(m.createdAt),
      };
    });

    const emergencies = emergenciesSnap.docs.map((d) => {
      const e = d.data();
      return {
        id: d.id,
        userName: e.userName ?? null,
        userPhone: e.userPhone ?? null,
        status: e.status ?? null,
        address: e.address ?? null,
        latitude: typeof e.latitude === "number" ? e.latitude : null,
        longitude: typeof e.longitude === "number" ? e.longitude : null,
        startedAt: iso(e.startedAt),
        whatsapp: e.whatsapp ? { status: e.whatsapp.status ?? null, sent: e.whatsapp.sent ?? 0, failed: e.whatsapp.failed ?? 0 } : null,
      };
    });

    return NextResponse.json({
      admin: { email: admin.email ?? null },
      dataAvailable: true,
      messages,
      emergencies,
      stats: {
        users: usersCount.data().count,
        activeEmergencies: emergencies.filter((e) => e.status === "active").length,
        messagesSent: messages.filter((m) => m.status === "sent").length,
        messagesFailed: messages.filter((m) => m.status === "failed").length,
      },
    });
  } catch (e) {
    return jsonError(e);
  }
}
