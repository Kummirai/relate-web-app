import { NextRequest } from "next/server";
import { ObjectId } from "mongodb";
import { auth } from "./auth";

export type ResolvedUser = { id: string; name: string | null };

/** A member as public.profiles knows them — the only role authority. */
export type MemberRecord = {
  /** Supabase auth uid. */
  uid: string;
  /** MongoDB user id, for the records and routes that have not moved yet. */
  legacyId: string | null;
  /** The member key both stores and every RPC understands. */
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  role: string;
};

const SUPABASE_URL = (
  process.env.SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  process.env.EXPO_PUBLIC_SUPABASE_URL ||
  ""
).replace(/\/$/, "");
const SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.EXPO_PUBLIC_SUPABASE_KEY ||
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
  "";
const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || "";

const memberByRequest = new WeakMap<NextRequest, Promise<MemberRecord | null>>();

function bearerToken(request: NextRequest): string | null {
  const value = request.headers.get("authorization") || "";
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

async function profileRow(column: "id" | "legacy_id", value: string): Promise<any | null> {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !value) return null;
  try {
    const url = new URL(`${SUPABASE_URL}/rest/v1/profiles`);
    url.searchParams.set("select", "id,legacy_id,name,full_name,email,image,role");
    url.searchParams.set(column, `eq.${value}`);
    url.searchParams.set("limit", "1");
    const res = await fetch(url.toString(), {
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const rows: any[] = await res.json();
    return rows?.[0] ?? null;
  } catch {
    return null;
  }
}

function toMember(row: any): MemberRecord {
  const uid = String(row.id ?? "");
  const legacyId = String(row.legacy_id ?? "").trim();
  // legacy_id is the MongoDB id for imported accounts and the uuid for anyone who
  // signed up afterwards, so preferring it addresses both the ported RPCs and the
  // routes that still query MongoDB.
  return {
    uid,
    legacyId: legacyId && legacyId !== uid ? legacyId : null,
    id: legacyId || uid,
    name: row.name || row.full_name || null,
    email: String(row.email ?? ""),
    image: row.image ?? null,
    role: String(row.role ?? "user"),
  };
}

/** Shapes a member like a user document for the routes that read one. */
export function memberDoc(member: MemberRecord): any {
  return {
    _id: ObjectId.isValid(member.id) ? new ObjectId(member.id) : member.id,
    id: member.id,
    name: member.name || member.email.split("@")[0] || "Member",
    email: member.email,
    image: member.image,
    role: member.role,
  };
}

/** The request's Supabase access token, resolved against the member table. */
async function bearerMember(request: NextRequest): Promise<MemberRecord | null> {
  const token = bearerToken(request);
  if (!token || !SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const user: any = await res.json();
    if (!user?.id) return null;
    const row = await profileRow("id", String(user.id));
    if (row) return toMember(row);
    // GoTrue knows them but the member table does not: an account predating the
    // signup trigger. They act as a member, never as an admin.
    return {
      uid: String(user.id),
      legacyId: null,
      id: String(user.id),
      name: user.user_metadata?.full_name || user.user_metadata?.name || null,
      email: String(user.email ?? ""),
      image: null,
      role: "user",
    };
  } catch {
    return null;
  }
}

/**
 * relateworld.org still signs in through a better-auth cookie. The cookie only
 * ever names the member; the role still comes from the member table, so a legacy
 * session cannot outrank a Supabase one.
 */
async function cookieMember(request: NextRequest): Promise<MemberRecord | null> {
  if (bearerToken(request)) return null;
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    const userId = String(session?.user?.id ?? "");
    if (!userId) return null;
    const row =
      (await profileRow("legacy_id", userId)) ?? (await profileRow("id", userId));
    if (row) return toMember(row);
    return {
      uid: "",
      legacyId: null,
      id: userId,
      name: session.user.name ?? null,
      email: String(session.user.email ?? ""),
      image: null,
      role: "user",
    };
  } catch {
    return null;
  }
}

/** Resolves the caller once per request: Supabase bearer first, then the legacy cookie. */
export function resolveMember(request: NextRequest): Promise<MemberRecord | null> {
  const pending = memberByRequest.get(request);
  if (pending) return pending;
  const next = (async () =>
    (await bearerMember(request)) ?? (await cookieMember(request)))().catch(() => null);
  memberByRequest.set(request, next);
  return next;
}

export async function resolveUser(request: NextRequest): Promise<string | null> {
  return (await resolveMember(request))?.id ?? null;
}

/**
 * Finds a member by either id form. The document keeps whatever MongoDB still
 * holds for the account, but the role always comes from the member table.
 */
export async function findUserById(db: any, id: string): Promise<any | null> {
  if (!id) return null;
  const fromMongo = async () => {
    const byId = await db.collection("user").findOne({ id });
    if (byId) return byId;
    if (ObjectId.isValid(id)) {
      return db.collection("user").findOne({ _id: new ObjectId(id) });
    }
    return null;
  };
  const row =
    (await profileRow("legacy_id", id)) ?? (await profileRow("id", id));
  if (!row) return fromMongo();
  const member = toMember(row);
  const doc = await fromMongo().catch(() => null);
  return { ...memberDoc(member), ...(doc ?? {}), id: member.id, role: member.role };
}

/** Resolves the member and returns them only when the member table says "admin". */
export async function requireAdmin(request: NextRequest): Promise<ResolvedUser | null> {
  const member = await resolveMember(request);
  if (!member || member.role !== "admin") return null;
  return { id: member.id, name: member.name };
}

/**
 * Returns "admin" when the requester is an admin, "owner" when they own the
 * item (matched by userId, or by author name for legacy items), else null.
 */
export async function resolveAdminOrOwner(
  request: NextRequest,
  item: { userId?: string | null; author?: string | null } | null,
): Promise<"admin" | "owner" | null> {
  const member = await resolveMember(request);
  if (!member) return null;
  if (member.role === "admin") return "admin";
  if (item) {
    const isOwner =
      item.userId === member.id ||
      (!item.userId && !!member.name && item.author === member.name);
    if (isOwner) return "owner";
  }
  return null;
}

/**
 * Returns the requester as a user document, but only when they are allowed to
 * create community groups — admins only (the old facilitator role gate was
 * retired).
 */
export async function requireGroupCreator(request: NextRequest): Promise<any | null> {
  const member = await resolveMember(request);
  if (!member || member.role !== "admin") return null;
  return memberDoc(member);
}

export async function resolveSession(request: NextRequest): Promise<ResolvedUser | null> {
  const member = await resolveMember(request);
  return member ? { id: member.id, name: member.name } : null;
}

export type ParticipantUser = { id: string; name: string; email: string; image: string | null };

export async function ensureIndexes(_db: any) {}

export async function fetchParticipants(db: any, userIds: string[]): Promise<Map<string, ParticipantUser>> {
  const map = new Map<string, ParticipantUser>();
  const unique = [...new Set(userIds.filter(Boolean))];
  if (unique.length === 0) return map;
  // Some user docs are keyed by better-auth's `id`, others only by `_id`.
  // Match either so group/event member avatars resolve regardless of which
  // id form is stored in joinedUserIds / rsvpUserIds.
  const objIds = unique
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));
  const query: any = { $or: [{ id: { $in: unique } }] };
  if (objIds.length) query.$or.push({ _id: { $in: objIds } });
  const users = await db
    .collection("user")
    .find(query)
    .project({ id: 1, name: 1, email: 1, image: 1 })
    .toArray();
  for (const u of users) {
    const entry: ParticipantUser = {
      id: u.id || u._id?.toString() || "",
      name: u.name || "Anonymous",
      email: u.email || "",
      image: u.image || null,
    };
    if (!entry.id) continue;
    map.set(entry.id, entry);
    // Key by both forms so lookups by either id format hit.
    if (u._id) map.set(u._id.toString(), entry);
  }
  return map;
}
