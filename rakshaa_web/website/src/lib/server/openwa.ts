// Server-only client for a self-hosted OpenWA gateway (https://github.com/rmyndharis/OpenWA).
// The API key lives only in server env vars; the mobile app and browser never see it.

export type WaSessionStatus =
  | "created"
  | "initializing"
  | "qr_ready"
  | "authenticating"
  | "ready"
  | "disconnected"
  | "action_required"
  | "failed";

export interface WaSession {
  id: string;
  name: string;
  status: WaSessionStatus;
  phone: string | null;
  pushName: string | null;
  connectedAt: string | null;
  lastActive: string | null;
  lastError: string | null;
  restriction: { kind: string; code: string; expiresAt: string | null } | null;
  engineLoaded: boolean;
}

export class OpenWAError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export function openwaConfig() {
  const url = (process.env.OPENWA_URL ?? "").trim().replace(/\/+$/, "").replace(/\/api$/, "");
  const apiKey = (process.env.OPENWA_API_KEY ?? "").trim();
  const sessionName = (process.env.OPENWA_SESSION_NAME ?? "rakshaa-main").trim();
  return { url, apiKey, sessionName, configured: Boolean(url && apiKey) };
}

async function call<T>(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string>; timeoutMs?: number; auth?: boolean } = {},
): Promise<T> {
  const { url, apiKey, configured } = openwaConfig();
  if (!configured) {
    throw new OpenWAError(503, "WhatsApp gateway is not configured (OPENWA_URL / OPENWA_API_KEY missing)", "NOT_CONFIGURED");
  }

  let res: Response;
  try {
    res = await fetch(`${url}/api${path}`, {
      method: init.method ?? "GET",
      headers: {
        ...(init.auth === false ? {} : { "X-API-Key": apiKey }),
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(init.timeoutMs ?? 20000),
      cache: "no-store",
    });
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    throw new OpenWAError(503, timedOut ? "WhatsApp gateway timed out" : "WhatsApp gateway is unreachable", "UNREACHABLE");
  }

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const body = (data ?? {}) as { message?: string | string[]; code?: string };
    const message = Array.isArray(body.message) ? body.message.join("; ") : body.message || `Gateway error ${res.status}`;
    throw new OpenWAError(res.status, message, body.code);
  }
  return data as T;
}

/** Public health probe; needs no key. */
export async function gatewayHealthy(): Promise<boolean> {
  try {
    await call("/health", { auth: false, timeoutMs: 6000 });
    return true;
  } catch {
    return false;
  }
}

// Cache the session id per server instance so the SOS path costs one gateway round trip.
let cachedSessionId: string | null = null;

export async function findMainSession(): Promise<WaSession | null> {
  const { sessionName } = openwaConfig();
  if (cachedSessionId) {
    try {
      return await call<WaSession>(`/sessions/${encodeURIComponent(cachedSessionId)}`);
    } catch (e) {
      if (!(e instanceof OpenWAError && e.status === 404)) throw e;
      cachedSessionId = null;
    }
  }
  const list = await call<WaSession[]>(`/sessions?name=${encodeURIComponent(sessionName)}`);
  const session = list[0] ?? null;
  cachedSessionId = session?.id ?? null;
  return session;
}

/** Finds the admin session, creating it if needed, and starts its engine so a QR is produced. */
export async function connectMainSession(): Promise<WaSession> {
  const { sessionName } = openwaConfig();
  let session = await findMainSession();
  if (!session) {
    session = await call<WaSession>("/sessions", { method: "POST", body: { name: sessionName } });
    cachedSessionId = session.id;
  }
  if (!session.engineLoaded) {
    try {
      session = await call<WaSession>(`/sessions/${session.id}/start`, { method: "POST", timeoutMs: 45000 });
    } catch (e) {
      // "already started / already starting" is fine: the engine is coming up.
      if (!(e instanceof OpenWAError && e.status === 400 && /already/i.test(e.message))) throw e;
      session = (await findMainSession()) ?? session;
    }
  }
  return session;
}

export async function getQr(sessionId: string): Promise<{ qrCode: string; status: WaSessionStatus }> {
  return call(`/sessions/${sessionId}/qr`);
}

/** Unlinks the device from the admin's phone; a stopped session is stopped-and-forgotten instead. */
export async function disconnectMainSession(): Promise<void> {
  const session = await findMainSession();
  if (!session) return;
  if (session.engineLoaded) {
    try {
      await call(`/sessions/${session.id}/logout`, { method: "POST", timeoutMs: 30000 });
      return;
    } catch (e) {
      if (!(e instanceof OpenWAError && (e.status === 400 || e.status === 502))) throw e;
    }
  }
  // Not running (or the unlink could not complete): delete the session so its stored credentials are purged.
  await call(`/sessions/${session.id}`, { method: "DELETE", timeoutMs: 30000 });
  cachedSessionId = null;
}

export async function sendText(
  sessionId: string,
  phoneDigits: string,
  text: string,
  idempotencyKey?: string,
): Promise<{ messageId: string; timestamp: number }> {
  return call(`/sessions/${sessionId}/messages/send-text`, {
    method: "POST",
    body: { chatId: `${phoneDigits}@c.us`, text, linkPreview: false },
    headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey.slice(0, 255) } : undefined,
    timeoutMs: 25000,
  });
}

/** Returns the ready admin session, or throws a 503 the app can show to the user. */
export async function requireReadySession(): Promise<WaSession> {
  const session = await findMainSession();
  if (!session || session.status !== "ready") {
    throw new OpenWAError(
      503,
      "The Rakshaa WhatsApp sender is not connected. An admin must link WhatsApp in the admin panel.",
      "WHATSAPP_NOT_CONNECTED",
    );
  }
  return session;
}

export interface StoredMessage {
  id: string;
  chatId: string;
  body: string | null;
  status: string | null;
  direction: string;
  timestamp: number | null;
  createdAt: string | null;
}

/** Messages the gateway stored for this session, newest first (GET /sessions/:id/messages). */
export async function listOutgoingMessages(sessionId: string, limit = 50): Promise<StoredMessage[]> {
  const data = await call<{ messages: StoredMessage[] }>(
    `/sessions/${sessionId}/messages?direction=outgoing&inlineMedia=false&limit=${Math.min(100, limit)}`,
  );
  return data.messages ?? [];
}
