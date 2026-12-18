// Server-only access to the Neon Postgres database (project "rakshaa").
// Holds what the server itself owns: signup codes, rate limits, the WhatsApp message log and the SOS log.
// User profiles and contacts stay in Firebase, where the app writes them.
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { HttpError } from "./http";

export function dbConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

let client: NeonQueryFunction<false, false> | undefined;

export function sql(): NeonQueryFunction<false, false> {
  if (client) return client;
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new HttpError(503, "Server setup incomplete: DATABASE_URL is missing.", "DATABASE_NOT_CONFIGURED");
  }
  client = neon(url);
  return client;
}
