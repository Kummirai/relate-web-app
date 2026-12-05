import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import {
  SEASON_CALENDAR_COLLECTION,
  LESSON_PROGRESS_COLLECTION,
  LESSON_STATUS,
  now,
  resolveUserDoc,
  seasonStartOf,
  isSummerBreak,
  monthOf,
} from "@/lib/couple";
import { ensureSparkDefaults } from "@/lib/spark-content";

/** GET  /api/couple/season   season calendar + current month activity
 *  POST /api/couple/season   admin: upsert season calendar config
 */

async function requireUser(request: NextRequest) {
  const session = await resolveSession(request);
  if (!session) return null;
  const db = await getDb();
  const user = await resolveUserDoc(db, session.id);
  return { user, session };
}

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireUser(request);
    if (!resolved) {
      return new Response(JSON.stringify({ error: "Sign in" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    const { user } = resolved;
    const db = await getDb();
    await ensureSparkDefaults(db);

    const calendar = await db.collection(SEASON_CALENDAR_COLLECTION).findOne({ _id: "season_calendar" });
    const reference = now();
    const seasonStart = seasonStartOf(reference);
    const currentMonth = monthOf(reference);

    const activities: Record<number, string> = (calendar?.activities || {}).reduce?.(
      (acc: Record<number, string>, entry: any) => {
        acc[Number(entry.month)] = entry.activity;
        return acc;
      },
      {},
    ) || {};

    const inBreak = isSummerBreak(reference);

    return new Response(
      JSON.stringify({
        data: {
          seasonStart,
          currentMonth,
          currentActivity: activities[currentMonth] || null,
          inBreak,
          activities,
          breakMessage:
            inBreak
              ? "Season break. Your saved vision and goals are visible read-only. Lessons resume in March."
              : null,
        },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("GET /api/couple/season error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

export async function POST(request: NextRequest) {
  try {
    const resolved = await requireUser(request);
    if (!resolved) {
      return new Response(JSON.stringify({ error: "Sign in" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    const { user } = resolved;
    const db = await getDb();
    const userDoc = await db.collection("user").findOne({ _id: user._id });
    if (!userDoc || userDoc.role !== "admin") {
      return new Response(JSON.stringify({ error: "Admin access required" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    const body = (await request.json().catch(() => ({}))) as {
      activities?: { month: number; activity: string }[];
    };
    const activities = Array.isArray(body?.activities) ? body.activities : [];

    for (const entry of activities) {
      if (typeof entry.month !== "number" || entry.month < 1 || entry.month > 12) {
        return new Response(JSON.stringify({ error: "Invalid month" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (typeof entry.activity !== "string" || !entry.activity.trim()) {
        return new Response(JSON.stringify({ error: "Activity text required" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    await db.collection(SEASON_CALENDAR_COLLECTION).updateOne(
      { _id: "season_calendar" },
      {
        $set: {
          activities,
          updatedAt: now(),
        },
        $setOnInsert: { _id: "season_calendar", createdAt: now() },
      },
      { upsert: true },
    );

    return new Response(
      JSON.stringify({ data: { ok: true, activities } }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("POST /api/couple/season error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}