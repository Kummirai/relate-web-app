import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import { errorJson, json } from "@/lib/spark-routine";
import {
  SOURCES_COLLECTION,
  cleanSourceInput,
  ensureSourceDefaults,
  listSources,
} from "@/lib/sources";
import { now } from "@/lib/couple";
import { requireAnchorStressUser } from "@/lib/anchor-stress";

/** GET  /api/anchor/stress/sources   the shared source library
 *  POST /api/anchor/stress/sources   admin: add or edit a source
 */
export async function GET(request: NextRequest) {
  try {
    const session = await resolveSession(request);
    if (!session) return errorJson("Sign in", 401);
    const db = await getDb();
    await ensureSourceDefaults(db);
    return json({ data: { sources: await listSources(db) } });
  } catch (error) {
    console.error("GET /api/anchor/stress/sources error:", error);
    return errorJson("Internal server error", 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const base = await requireAnchorStressUser(request);
    if ("response" in base) return base.response;
    if (base.user.role !== "admin") return errorJson("Admin access required", 403);
    const { db } = base;

    const body = (await request.json().catch(() => ({}))) as {
      id?: unknown;
      title?: unknown;
      kind?: unknown;
      publisher?: unknown;
      year?: unknown;
      url?: unknown;
      verse?: unknown;
      translation?: unknown;
      lastChecked?: unknown;
    };
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) return errorJson("A source id is required", 400);
    const clean = cleanSourceInput(body);
    if (!clean) {
      return errorJson("A title is required and links must start with http or https", 400);
    }

    await ensureSourceDefaults(db);
    await db.collection(SOURCES_COLLECTION).updateOne(
      { _id: id as any },
      {
        $set: { ...clean, updatedAt: now() },
        $setOnInsert: { createdAt: now() },
      },
      { upsert: true },
    );

    return json({ data: { ok: true, id } });
  } catch (error) {
    console.error("POST /api/anchor/stress/sources error:", error);
    return errorJson("Internal server error", 500);
  }
}
