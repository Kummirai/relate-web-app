import { NextRequest } from "next/server";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import {
  PROGRESS_UPDATES_COLLECTION,
  COUPLE_GOAL_COLLECTION,
  COUPLES_COLLECTION,
  now,
  resolveUserDoc,
} from "@/lib/couple";

/** GET  /api/couple/progress   progress entries for the couple's goal
 *  POST /api/couple/progress   enter or correct the running total set aside
 */

async function requireCouple(request: NextRequest) {
  const session = await resolveSession(request);
  if (!session) return null;
  const db = await getDb();
  const user = await resolveUserDoc(db, session.id);
  if (!user) return null;
  const couple = await db.collection(COUPLES_COLLECTION).findOne({
    $or: [{ spouseA: user._id.toString() }, { spouseB: user._id.toString() }],
    status: "linked",
  });
  if (!couple) return null;
  return { db, user, couple };
}

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireCouple(request);
    if (!resolved) {
      return new Response(JSON.stringify({ error: "Sign in and link a couple" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    const { db, user, couple } = resolved;

    const entries = await db.collection(PROGRESS_UPDATES_COLLECTION).find({
      coupleId: couple._id.toString(),
    }).sort({ createdAt: -1 }).toArray();

    const me = user._id.toString();

    return new Response(
      JSON.stringify({
        data: {
          coupleId: couple._id.toString(),
          myId: me,
          entries: entries.map((e: any) => ({
            id: e._id.toString(),
            amountSetAside: e.amountSetAside,
            note: e.note || null,
            enteredBy: e.enteredBy,
            enteredByName: e.enteredByName,
            createdAt: e.createdAt,
            updatedAt: e.updatedAt,
          })),
        },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("GET /api/couple/progress error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

export async function POST(request: NextRequest) {
  try {
    const resolved = await requireCouple(request);
    if (!resolved) {
      return new Response(JSON.stringify({ error: "Sign in and link a couple" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    const { db, user, couple } = resolved;

    const body = (await request.json().catch(() => ({}))) as {
      amountSetAside?: number;
      note?: string;
      entryId?: string;
    };
    const amountSetAside = Number.isFinite(body.amountSetAside) ? body.amountSetAside : null;
    const note = typeof body.note === "string" ? body.note.trim() : "";
    const entryId = body.entryId;

    if (amountSetAside === null || amountSetAside < 0) {
      return new Response(JSON.stringify({ error: "amountSetAside must be a number >= 0" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const me = user._id.toString();
    const meDoc = await db.collection("user").findOne({ _id: user._id });
    const nowTs = now();

    if (entryId) {
      // Correct an existing entry attributed to this spouse (edit history kept).
      const entryFilter: any = {
        coupleId: couple._id.toString(),
        enteredBy: me,
      };
      if (ObjectId.isValid(entryId)) entryFilter._id = new ObjectId(entryId);
      else entryFilter._id = entryId;
      const existing = await db.collection(PROGRESS_UPDATES_COLLECTION).findOne(entryFilter);
      if (!existing) {
        return new Response(JSON.stringify({ error: "Entry not found or not yours" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      const history = Array.isArray(existing.editHistory) ? existing.editHistory : [];
      history.push({ amountSetAside: existing.amountSetAside, at: existing.updatedAt || existing.createdAt });
      await db.collection(PROGRESS_UPDATES_COLLECTION).updateOne(
        { _id: existing._id },
        {
          $set: { amountSetAside, note, updatedAt: nowTs },
          $push: { editHistory: { $each: history.slice(-10) } },
        },
      );
      // The running total is always the newest entry, even when an older entry
      // is corrected.
      const latest = await db
        .collection(PROGRESS_UPDATES_COLLECTION)
        .findOne({ coupleId: couple._id.toString() }, { sort: { createdAt: -1 } });
      await db.collection(COUPLE_GOAL_COLLECTION).updateOne(
        { coupleId: couple._id.toString() },
        { $set: { amountSetAside: latest?.amountSetAside ?? amountSetAside, updatedAt: nowTs } },
      );
    } else {
      await db.collection(PROGRESS_UPDATES_COLLECTION).insertOne({
        _id: new ObjectId(),
        coupleId: couple._id.toString(),
        amountSetAside,
        note,
        enteredBy: me,
        enteredByName: meDoc?.name ?? meDoc?.email ?? "Spouse",
        createdAt: nowTs,
        updatedAt: nowTs,
        editHistory: [],
      });
      // Keep the goal's amountSetAside in sync with the latest entry.
      await db.collection(COUPLE_GOAL_COLLECTION).updateOne(
        { coupleId: couple._id.toString() },
        { $set: { amountSetAside, updatedAt: nowTs } },
      );
    }

    return new Response(
      JSON.stringify({ data: { ok: true } }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("POST /api/couple/progress error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}