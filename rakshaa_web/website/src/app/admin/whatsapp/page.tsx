"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  LogOut,
  MessageCircle,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  X,
  XCircle,
} from "lucide-react";
import { adminApi, AdminApiError } from "@/lib/admin-api";

type SessionStatus = "created" | "initializing" | "qr_ready" | "authenticating" | "ready" | "disconnected" | "action_required" | "failed";

interface WaSession {
  id: string;
  name: string;
  status: SessionStatus;
  phone: string | null;
  pushName: string | null;
  connectedAt: string | null;
  lastError: string | null;
  restriction: { kind: string; code: string; expiresAt: string | null } | null;
  engineLoaded: boolean;
}

interface ConfigStatus {
  openwaUrl: { present: boolean; host: string | null };
  openwaApiKey: { present: boolean; last4: string | null };
  sessionName: string;
  firebaseAdmin: { present: boolean };
  database?: { present: boolean };
}

interface StatusResponse {
  config: ConfigStatus;
  gateway?: { configured: boolean; reachable: boolean };
  session?: WaSession | null;
  sessionError?: string | null;
}

interface LogRow {
  id: string;
  kind: "sos" | "otp" | "test";
  status: "sent" | "failed";
  recipientPhone: string;
  recipientName?: string;
  userName?: string;
  emergencyId?: string;
  preview: string;
  error?: string;
  createdAt?: string | null;
}

const POLLING_STATUSES: SessionStatus[] = ["created", "initializing", "qr_ready", "authenticating"];

export default function WhatsAppCenterPage() {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState<"connect" | "logout" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [selected, setSelected] = useState<LogRow | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await adminApi<StatusResponse>("/api/admin/whatsapp");
      setStatus(data);
      setLoadError(null);
      if (data.session?.status === "qr_ready") {
        const q = await adminApi<{ qrCode: string | null }>("/api/admin/whatsapp/qr");
        setQr(q.qrCode);
      } else {
        setQr(null);
      }
    } catch (e) {
      if (e instanceof AdminApiError && e.body?.config) setStatus({ config: e.body.config as ConfigStatus });
      setLoadError(e instanceof Error ? e.message : "Could not load WhatsApp status");
    }
  }, []);

  // Initial load, then poll every 3s while the session is pairing.
  useEffect(() => {
    const t = setTimeout(refresh, 0);
    return () => clearTimeout(t);
  }, [refresh]);

  const sessionStatus = status?.session?.status;
  useEffect(() => {
    if (pollRef.current) clearTimeout(pollRef.current);
    if (sessionStatus && POLLING_STATUSES.includes(sessionStatus)) {
      pollRef.current = setTimeout(refresh, 3000);
    }
    return () => {
      if (pollRef.current) clearTimeout(pollRef.current);
    };
  }, [sessionStatus, status, refresh]);

  // Message log from the server (Neon), refreshed every 10 seconds.
  const loadLogs = useCallback(async () => {
    try {
      const data = await adminApi<{ messages: LogRow[]; dataAvailable: boolean; reason?: string }>("/api/admin/overview");
      setLogs(data.messages ?? []);
      setLogsError(data.dataAvailable ? null : data.reason ?? "History is not available yet.");
    } catch (e) {
      setLogsError(e instanceof Error ? e.message : "Could not load messages");
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(loadLogs, 0);
    const timer = setInterval(loadLogs, 10000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [loadLogs]);

  const connect = async () => {
    setBusy("connect");
    setActionError(null);
    try {
      await adminApi("/api/admin/whatsapp/connect", { method: "POST" });
      await refresh();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Could not start the session");
    } finally {
      setBusy(null);
    }
  };

  const logout = async () => {
    if (!window.confirm("Disconnect this WhatsApp? SOS alerts and signup codes will stop until you link a number again.")) return;
    setBusy("logout");
    setActionError(null);
    try {
      await adminApi("/api/admin/whatsapp/logout", { method: "POST" });
      await refresh();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Could not disconnect");
    } finally {
      setBusy(null);
    }
  };

  const session = status?.session ?? null;
  const sent = logs.filter((l) => l.status === "sent").length;
  const failed = logs.filter((l) => l.status === "failed").length;
  const sos = logs.filter((l) => l.kind === "sos").length;
  const otp = logs.filter((l) => l.kind === "otp").length;

  return (
    <div className="space-y-6 max-w-7xl mx-auto h-full flex flex-col">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0">
        <div>
          <h2 className="text-2xl font-bold text-rakshaa-navy">WhatsApp Center</h2>
          <p className="text-rakshaa-muted mt-1 text-sm">
            Link the WhatsApp number that sends SOS alerts and signup codes, and watch every message it sends.
          </p>
        </div>
        <button
          onClick={refresh}
          className="flex items-center space-x-2 px-3 py-2 bg-white border border-rakshaa-border rounded-lg text-rakshaa-navy font-medium hover:bg-rakshaa-bg transition-colors text-sm self-start"
        >
          <RefreshCw size={16} />
          <span>Refresh</span>
        </button>
      </div>

      {loadError && <Banner tone="danger" text={loadError} />}
      {actionError && <Banner tone="danger" text={actionError} />}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 shrink-0">
        {/* Connection */}
        <div className="lg:col-span-2 bg-white p-6 rounded-xl border border-rakshaa-border shadow-sm">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#25D366]/10 text-[#128C7E] flex items-center justify-center">
                <MessageCircle size={22} />
              </div>
              <div>
                <h3 className="font-bold text-rakshaa-navy">Admin WhatsApp</h3>
                <p className="text-xs text-rakshaa-muted">Session “{status?.config.sessionName ?? "rakshaa-main"}” on your OpenWA gateway</p>
              </div>
            </div>
            <StatusBadge status={session?.status} reachable={status?.gateway?.reachable} />
          </div>

          <div className="mt-6">
            {!status?.gateway?.configured ? (
              <p className="text-sm text-rakshaa-muted">
                Add <code className="font-mono text-rakshaa-navy">OPENWA_URL</code> and <code className="font-mono text-rakshaa-navy">OPENWA_API_KEY</code> to the
                website&apos;s environment variables, redeploy, then come back here to link WhatsApp.
              </p>
            ) : !status.gateway.reachable ? (
              <p className="text-sm text-rakshaa-muted">
                The OpenWA gateway at <b>{status.config.openwaUrl.host}</b> isn&apos;t responding. Check that the server is running.
              </p>
            ) : session?.status === "ready" ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <Smartphone className="text-rakshaa-success" size={28} />
                  <div>
                    <p className="text-lg font-bold text-rakshaa-navy">{session.phone ? `+${session.phone}` : "Connected"}</p>
                    <p className="text-xs text-rakshaa-muted">
                      {session.pushName ?? "WhatsApp"}
                      {session.connectedAt ? ` · linked ${new Date(session.connectedAt).toLocaleString()}` : ""}
                    </p>
                  </div>
                </div>
                <button
                  onClick={logout}
                  disabled={busy !== null}
                  className="flex items-center justify-center space-x-2 px-4 py-2 border border-rakshaa-danger/30 text-rakshaa-danger rounded-lg font-semibold text-sm hover:bg-rakshaa-danger/5 disabled:opacity-50"
                >
                  {busy === "logout" ? <Loader2 size={16} className="animate-spin" /> : <LogOut size={16} />}
                  <span>Disconnect</span>
                </button>
              </div>
            ) : session?.status === "qr_ready" ? (
              <div className="flex flex-col sm:flex-row gap-6 items-center">
                <div className="w-56 h-56 bg-white border border-rakshaa-border rounded-xl flex items-center justify-center p-2 shrink-0">
                  {qr ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={qr} alt="WhatsApp pairing QR code" className="w-full h-full object-contain" />
                  ) : (
                    <Loader2 className="animate-spin text-rakshaa-muted" />
                  )}
                </div>
                <ol className="text-sm text-rakshaa-navy space-y-2 list-decimal pl-5">
                  <li>Open WhatsApp on the phone with the Rakshaa sender number.</li>
                  <li>
                    Go to <b>Settings → Linked devices → Link a device</b>.
                  </li>
                  <li>Scan this code. It refreshes automatically, so keep this page open.</li>
                  <li className="text-rakshaa-muted">Use a dedicated number, not your personal one.</li>
                </ol>
              </div>
            ) : session && ["initializing", "authenticating", "created"].includes(session.status) && session.engineLoaded ? (
              <div className="flex items-center gap-3 text-sm text-rakshaa-muted">
                <Loader2 className="animate-spin" size={18} />
                {session.status === "authenticating" ? "Linking your phone…" : "Starting WhatsApp… the QR code will appear in a few seconds."}
              </div>
            ) : (
              <div className="space-y-4">
                {session?.lastError && <Banner tone="danger" text={session.lastError} />}
                {status.sessionError && <Banner tone="danger" text={status.sessionError} />}
                <p className="text-sm text-rakshaa-muted">
                  No WhatsApp is linked. SOS alerts and signup codes can&apos;t be sent until you connect one.
                </p>
                <button
                  onClick={connect}
                  disabled={busy !== null}
                  className="flex items-center space-x-2 px-4 py-2 bg-[#25D366] text-white rounded-lg font-semibold text-sm hover:bg-[#1ebe5b] disabled:opacity-50"
                >
                  {busy === "connect" ? <Loader2 size={16} className="animate-spin" /> : <QrCode size={16} />}
                  <span>Connect WhatsApp</span>
                </button>
              </div>
            )}

            {session?.restriction && (
              <div className="mt-4">
                <Banner
                  tone="warning"
                  text={`WhatsApp has restricted this number (${session.restriction.kind}${session.restriction.expiresAt ? ` until ${new Date(session.restriction.expiresAt).toLocaleString()}` : ""}). Alerts to new contacts may not be delivered.`}
                />
              </div>
            )}
          </div>
        </div>

        {/* Credentials checklist */}
        <div className="bg-white p-6 rounded-xl border border-rakshaa-border shadow-sm">
          <div className="flex items-center gap-2 mb-4">
            <ShieldCheck size={18} className="text-rakshaa-navy" />
            <h3 className="font-bold text-rakshaa-navy">Server credentials</h3>
          </div>
          <ul className="space-y-3 text-sm">
            <CheckRow ok={status?.config.openwaUrl.present} label="OPENWA_URL" detail={status?.config.openwaUrl.host ?? "missing"} />
            <CheckRow
              ok={status?.config.openwaApiKey.present}
              label="OPENWA_API_KEY"
              detail={status?.config.openwaApiKey.last4 ? `••••${status.config.openwaApiKey.last4}` : "missing"}
            />
            <CheckRow ok={(status?.config.database ?? status?.config.firebaseAdmin)?.present} label="DATABASE_URL" detail={(status?.config.database ?? status?.config.firebaseAdmin)?.present ? "Neon connected" : "missing"} />
            <CheckRow ok={status?.gateway?.reachable} label="Gateway reachable" detail={status?.gateway ? (status.gateway.reachable ? "online" : "offline") : "—"} />
            <CheckRow ok={session?.status === "ready"} label="WhatsApp linked" detail={session?.status ?? "no session"} />
          </ul>
          <p className="text-[11px] text-rakshaa-muted mt-4">Keys are read from server environment variables and are never sent to the browser or the app.</p>
        </div>
      </div>

      <TestMessageCard disabled={session?.status !== "ready"} />

      {/* KPIs for the loaded log window */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 shrink-0">
        <Kpi label="Sent" value={sent} />
        <Kpi label="Failed" value={failed} danger />
        <Kpi label="SOS alerts" value={sos} />
        <Kpi label="Signup codes" value={otp} />
      </div>

      {/* Message log */}
      <div className="bg-white border border-rakshaa-border rounded-xl shadow-sm flex-1 flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-rakshaa-border flex items-center justify-between">
          <h3 className="font-bold text-rakshaa-navy text-sm">Recent messages</h3>
          <span className="text-xs text-rakshaa-muted">Last {logs.length} · refreshes every 10s</span>
        </div>
        {logsError && <div className="p-4"><Banner tone="danger" text={`Could not load messages: ${logsError}`} /></div>}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-rakshaa-bg border-b border-rakshaa-border">
                {["Time", "Triggered by", "Recipient", "Type", "Preview", "Status"].map((h) => (
                  <th key={h} className="py-3 px-4 text-xs font-semibold text-rakshaa-muted uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-rakshaa-border">
              {logs.length === 0 && !logsError && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-rakshaa-muted">No messages yet. They appear here as soon as one is sent.</td>
                </tr>
              )}
              {logs.map((l) => (
                <tr key={l.id} onClick={() => setSelected(l)} className="hover:bg-rakshaa-bg/50 transition-colors cursor-pointer">
                  <td className="py-3 px-4 text-xs font-mono text-rakshaa-muted whitespace-nowrap">{formatTime(l.createdAt)}</td>
                  <td className="py-3 px-4 text-sm font-medium text-rakshaa-navy">{l.userName ?? (l.kind === "otp" ? "Signup" : "—")}</td>
                  <td className="py-3 px-4 text-sm text-rakshaa-navy whitespace-nowrap">
                    {l.recipientName ? `${l.recipientName} · ` : ""}+{l.recipientPhone}
                  </td>
                  <td className="py-3 px-4"><KindLabel kind={l.kind} /></td>
                  <td className="py-3 px-4 text-sm text-rakshaa-muted truncate max-w-xs">{l.preview}</td>
                  <td className="py-3 px-4"><DeliveryBadge status={l.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <AnimatePresence>
        {selected && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setSelected(null)} className="absolute inset-0 bg-rakshaa-navy/40 backdrop-blur-sm" />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="relative w-full max-w-lg bg-white rounded-2xl shadow-2xl overflow-hidden"
            >
              <div className="bg-rakshaa-bg p-5 flex justify-between items-start border-b border-rakshaa-border">
                <div>
                  <h3 className="text-lg font-bold text-rakshaa-navy">Message details</h3>
                  <p className="text-xs text-rakshaa-muted mt-0.5">{formatTime(selected.createdAt)}</p>
                </div>
                <button onClick={() => setSelected(null)} className="p-2 bg-white border border-rakshaa-border text-rakshaa-muted hover:text-rakshaa-navy rounded-full">
                  <X size={18} />
                </button>
              </div>
              <div className="p-5 space-y-3 text-sm">
                <Detail label="Status"><DeliveryBadge status={selected.status} /></Detail>
                <Detail label="Type"><KindLabel kind={selected.kind} /></Detail>
                <Detail label="Triggered by">{selected.userName ?? "—"}</Detail>
                <Detail label="Recipient">{selected.recipientName ? `${selected.recipientName} (+${selected.recipientPhone})` : `+${selected.recipientPhone}`}</Detail>
                {selected.emergencyId && <Detail label="Emergency">{selected.emergencyId}</Detail>}
                {selected.error && <Banner tone="danger" text={selected.error} />}
                <div className="bg-[#EFEAE2] p-4 rounded-xl">
                  <p className="bg-white p-3 rounded-lg text-[13px] text-gray-800 whitespace-pre-wrap">{selected.preview}{selected.preview.length >= 160 ? "…" : ""}</p>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

function TestMessageCard({ disabled }: { disabled: boolean }) {
  const [phone, setPhone] = useState("");
  const [text, setText] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "sending" | "ok" | "error"; msg?: string }>({ kind: "idle" });

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setState({ kind: "sending" });
    try {
      await adminApi("/api/admin/whatsapp/test", { method: "POST", body: { phone, text } });
      setState({ kind: "ok", msg: "Test message sent." });
    } catch (err) {
      setState({ kind: "error", msg: err instanceof Error ? err.message : "Send failed" });
    }
  };

  return (
    <form onSubmit={send} className="bg-white p-5 rounded-xl border border-rakshaa-border shadow-sm flex flex-col md:flex-row md:items-end gap-3 shrink-0">
      <div className="flex-1">
        <label className="block text-xs font-semibold text-rakshaa-muted uppercase mb-1.5">Send a test message</label>
        <input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="Mobile number, e.g. 98XXXXXXXX"
          className="w-full px-3 py-2 border border-rakshaa-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-rakshaa-coral/50"
        />
      </div>
      <div className="flex-[2]">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Message (optional)"
          className="w-full px-3 py-2 border border-rakshaa-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-rakshaa-coral/50"
        />
      </div>
      <button
        type="submit"
        disabled={disabled || !phone || state.kind === "sending"}
        className="flex items-center justify-center space-x-2 px-4 py-2 bg-rakshaa-navy text-white rounded-lg font-semibold text-sm disabled:opacity-40"
      >
        {state.kind === "sending" ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
        <span>Send</span>
      </button>
      {state.msg && (
        <p className={`text-xs md:self-center ${state.kind === "ok" ? "text-rakshaa-success" : "text-rakshaa-danger"}`}>{state.msg}</p>
      )}
    </form>
  );
}

function StatusBadge({ status, reachable }: { status?: SessionStatus; reachable?: boolean }) {
  let label = "Not connected";
  let cls = "bg-rakshaa-bg text-rakshaa-muted";
  if (reachable === false) {
    label = "Gateway offline";
    cls = "bg-rakshaa-danger/10 text-rakshaa-danger";
  } else if (status === "ready") {
    label = "Connected";
    cls = "bg-rakshaa-success/10 text-rakshaa-success";
  } else if (status === "qr_ready") {
    label = "Scan QR";
    cls = "bg-rakshaa-warning/10 text-rakshaa-warning";
  } else if (status === "initializing" || status === "authenticating") {
    label = "Connecting";
    cls = "bg-rakshaa-warning/10 text-rakshaa-warning";
  } else if (status === "failed" || status === "action_required") {
    label = "Needs attention";
    cls = "bg-rakshaa-danger/10 text-rakshaa-danger";
  }
  return <span className={`px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap ${cls}`}>{label}</span>;
}

function CheckRow({ ok, label, detail }: { ok?: boolean; label: string; detail: string }) {
  return (
    <li className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-2 font-medium text-rakshaa-navy">
        {ok ? <CheckCircle2 size={16} className="text-rakshaa-success" /> : <XCircle size={16} className="text-rakshaa-danger" />}
        <span className="font-mono text-xs">{label}</span>
      </span>
      <span className="text-xs text-rakshaa-muted truncate max-w-[50%] text-right">{detail}</span>
    </li>
  );
}

function Banner({ tone, text }: { tone: "danger" | "warning"; text: string }) {
  const cls = tone === "danger" ? "bg-rakshaa-danger/10 border-rakshaa-danger/20 text-rakshaa-danger" : "bg-rakshaa-warning/10 border-rakshaa-warning/20 text-rakshaa-warning";
  return (
    <div className={`border text-sm font-medium p-3 rounded-lg flex items-start gap-2 ${cls}`}>
      <AlertCircle size={16} className="mt-0.5 shrink-0" />
      <span>{text}</span>
    </div>
  );
}

function Kpi({ label, value, danger }: { label: string; value: number; danger?: boolean }) {
  return (
    <div className="bg-white p-4 rounded-xl border border-rakshaa-border shadow-sm">
      <p className="text-rakshaa-muted text-xs font-semibold uppercase">{label}</p>
      <p className={`text-2xl font-bold mt-1 ${danger && value > 0 ? "text-rakshaa-danger" : "text-rakshaa-navy"}`}>{value}</p>
    </div>
  );
}

function KindLabel({ kind }: { kind: LogRow["kind"] }) {
  const map = { sos: ["Emergency alert", "text-rakshaa-danger"], otp: ["Signup code", "text-rakshaa-navy"], test: ["Test", "text-rakshaa-muted"] } as const;
  const [label, cls] = map[kind] ?? ["Message", "text-rakshaa-navy"];
  return <span className={`text-xs font-bold ${cls}`}>{label}</span>;
}

function DeliveryBadge({ status }: { status: LogRow["status"] }) {
  const ok = status === "sent";
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold tracking-wider ${ok ? "text-rakshaa-success bg-rakshaa-success/10" : "text-rakshaa-danger bg-rakshaa-danger/10"}`}>
      {ok ? <CheckCircle2 size={10} className="mr-1" /> : <AlertCircle size={10} className="mr-1" />}
      {ok ? "SENT" : "FAILED"}
    </span>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between items-center gap-4">
      <span className="text-rakshaa-muted">{label}</span>
      <span className="font-semibold text-rakshaa-navy text-right">{children}</span>
    </div>
  );
}

function formatTime(ts?: string | null) {
  if (!ts) return "just now";
  return new Date(ts).toLocaleString();
}
