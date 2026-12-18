import { NextResponse } from "next/server";
import { OpenWAError } from "./openwa";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function jsonError(err: unknown) {
  if (err instanceof HttpError) {
    return NextResponse.json({ error: err.message, code: err.code, ...err.extra }, { status: err.status });
  }
  if (err instanceof OpenWAError) {
    // Gateway auth/config problems are ours, not the caller's: surface them as 502/503.
    const status = err.status === 503 ? 503 : 502;
    return NextResponse.json({ error: err.message, code: err.code ?? "GATEWAY_ERROR" }, { status });
  }
  console.error("[api] unexpected error", err);
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, "Request body must be valid JSON");
  }
}

/** Best-effort client IP behind Vercel / a reverse proxy. */
export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}
