/**
 * PostgREST RPC caller for the tables that now live in Supabase.
 *
 * The mobile app calls these functions with its own Supabase session, so
 * `auth.uid()` identifies the caller. The web console signs in through this
 * backend with a cookie Postgres never sees, so the proxy calls with the service
 * key and names the member it verified (`p_actor`). Postgres honours an actor
 * from a service-role caller only, which is why the admin gate stays in the
 * database instead of being duplicated here.
 *
 * Missing configuration is an error rather than an empty result: a storefront
 * that silently shows nothing looks like an empty catalogue.
 */
import { NextResponse } from "next/server";

const SUPABASE_URL =
  process.env.SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  process.env.EXPO_PUBLIC_SUPABASE_URL ||
  "";
const SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || "";

/** Raised when the RPC failed, carrying the status the route should return. */
export class SupabaseRpcError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 400, code = "") {
    super(message);
    this.name = "SupabaseRpcError";
    this.status = status;
    this.code = code;
  }
}

export function isSupabaseRpcConfigured(): boolean {
  return !!(SUPABASE_URL && SERVICE_ROLE_KEY);
}

/** PostgREST wraps a single-column result set as `[{ <fn>: value }]`. */
function unwrap(fn: string, body: unknown): unknown {
  if (!Array.isArray(body) || body.length !== 1) return body;
  const row = body[0] as Record<string, unknown> | null;
  if (!row || typeof row !== "object" || !(fn in row)) return body;
  if (Object.keys(row).length !== 1) return body;
  return row[fn];
}

/**
 * SQLSTATEs the RPCs raise, and the HTTP status each one becomes.
 *
 * `42501` is Postgres' own privilege code, used for "not signed in" and "not an
 * admin". The `45P..` codes are ours: a domain rule needs to say *why* it refused,
 * and a route should not have to recognise the wording of an error message to
 * answer with the right status. `45P03` is the row that exists but belongs to
 * someone else — the minutes publisher, or an action item's assignee — which is
 * forbidden rather than unauthorised, because the caller did sign in.
 */
const RPC_STATUS: Record<string, number> = {
  "42501": 401,
  "45P03": 403,
  "45P04": 404,
  "45P09": 409,
};

/**
 * Calls `/rest/v1/rpc/<fn>` with named parameters. `p_actor` is added when the
 * route knows whose request this is, so a null or empty actor is left out and
 * Postgres falls back to the caller's own session.
 */
export async function supabaseRpc<T>(
  fn: string,
  params: Record<string, unknown> = {},
  actor?: string | null,
): Promise<T> {
  if (!isSupabaseRpcConfigured()) {
    throw new SupabaseRpcError("Data service is not configured", 503);
  }

  const body: Record<string, unknown> = { ...params };
  const who = typeof actor === "string" ? actor.trim() : "";
  if (who) body.p_actor = who;

  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text.slice(0, 300) };
    }
  }

  if (!response.ok) {
    const detail = (parsed ?? {}) as Record<string, unknown>;
    const code = typeof detail.code === "string" ? detail.code : "";
    const message =
      typeof detail.message === "string" && detail.message.trim()
        ? detail.message.trim()
        : `Data request failed (${response.status})`;
    // Postgres' privilege code and the app's own 45P.. codes carry the status;
    // anything else is a bad request unless the platform itself failed.
    const status = RPC_STATUS[code] ?? (response.status >= 500 ? 502 : 400);
    throw new SupabaseRpcError(message, status, code);
  }

  return unwrap(fn, parsed) as T;
}

/** Maps an RPC failure onto the `{ error }` body and status the routes returned. */
export function rpcFailureResponse(err: unknown, fallback: string): NextResponse {
  if (err instanceof SupabaseRpcError) {
    if (err.status === 401) {
      return NextResponse.json({ error: err.message || "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export type ActivityEntry = {
  type: string;
  section?: string;
  itemId?: string | null;
  itemTitle?: string | null;
  details?: Record<string, unknown> | null;
  /** The member the entry is about; defaults to the actor. */
  subject?: string | null;
};

/**
 * Appends one `user_activity` row. Activity is a side effect of the action that
 * logged it, so a failed write is reported and swallowed rather than turning an
 * RSVP or a role change into an error the member has to retry.
 */
export async function recordActivity(
  actor: string,
  entry: ActivityEntry,
): Promise<boolean> {
  try {
    await supabaseRpc("activity_record", {
      p_type: entry.type,
      p_section: entry.section ?? null,
      p_item_id: entry.itemId ?? null,
      p_item_title: entry.itemTitle ?? null,
      p_details: entry.details ?? null,
      p_user_id: entry.subject ?? null,
    }, actor);
    return true;
  } catch (err) {
    console.error(`[activity] ${entry.type} was not logged`, err);
    return false;
  }
}
