import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import {
  LESSON_CONTENT_COLLECTION,
  LESSON_PROGRESS_COLLECTION,
  now,
  resolveUserDoc,
} from "@/lib/couple";
import { ensureSparkDefaults } from "@/lib/spark-content";
import { lessonAvailability } from "@/lib/spark-routine";

/** GET  /api/couple/lessons?lessonId=<id>&season=<year>
 *  Returns lesson content + the caller's couple progress for that lesson.
 *  Content is public-ish (text only), but progress & answers are spouse-gated.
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
    const { searchParams } = new URL(request.url);
    const lessonId = String(searchParams.get("lessonId") || "").trim();
    const season = String(searchParams.get("season") || "").trim() || String(new Date().getUTCFullYear());

    const resolved = await requireUser(request);
    const db = await getDb();
    await ensureSparkDefaults(db);

    if (!lessonId) {
      const contents = await db.collection(LESSON_CONTENT_COLLECTION).find({}).sort({ month: 1 }).toArray();
      const progressByLesson = new Map<string, any>();
      if (resolved) {
        const couple = await db.collection("couples").findOne({
          $or: [
            { spouseA: resolved.user._id.toString() },
            { spouseB: resolved.user._id.toString() },
          ],
          status: "linked",
        });
        if (couple) {
          const rows = await db
            .collection(LESSON_PROGRESS_COLLECTION)
            .find({ coupleId: couple._id.toString(), season })
            .toArray();
          for (const row of rows) progressByLesson.set(row.lessonId, row);
        }
      }
      const lessons = contents.map((content: any) => {
        const { available, unlocksAt } = lessonAvailability(Number(content.month));
        const progress = progressByLesson.get(content.id);
        return {
          id: content.id,
          title: content.title,
          month: content.month,
          planYear: content.planYear ?? 1,
          available,
          unlocksAt,
          status: progress?.status ?? (available ? "available" : "locked"),
          completedAt: progress?.completedAt ?? null,
        };
      });
      return new Response(JSON.stringify({ data: { lessons, season } }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    const content = await db.collection(LESSON_CONTENT_COLLECTION).findOne({ id: lessonId });
    if (!content) {
      return new Response(JSON.stringify({ error: "Lesson not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    let progress: any = null;
    if (resolved) {
      const { user } = resolved;
      const couple = await db.collection("couples").findOne({
        $or: [{ spouseA: user._id.toString() }, { spouseB: user._id.toString() }],
        status: "linked",
      });
      if (couple) {
        progress = await db.collection(LESSON_PROGRESS_COLLECTION).findOne({
          coupleId: couple._id.toString(),
          lessonId,
          season,
        });
      }
    }

    return new Response(
      JSON.stringify({
        data: {
          id: content.id,
          title: content.title,
          text: content.text,
          sources: content.sources || [],
          scripture: content.scripture || null,
          prompts: content.prompts || [],
          month: content.month,
          planYear: content.planYear,
          available: lessonAvailability(Number(content.month)).available,
          progress: progress
            ? {
                status: progress.status,
                completedAt: progress.completedAt,
              }
            : { status: "locked" },
        },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("GET /api/couple/lessons error:", error);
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
      id?: string;
      title?: string;
      text?: string;
      sources?: any[];
      scripture?: any;
      prompts?: any[];
      month?: number;
      planYear?: number;
    };
    if (!body.id || typeof body.title !== "string" || typeof body.text !== "string") {
      return new Response(JSON.stringify({ error: "id, title and text are required" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    await db.collection(LESSON_CONTENT_COLLECTION).updateOne(
      { id: body.id },
      {
        $set: {
          title: body.title,
          text: body.text,
          sources: body.sources || [],
          scripture: body.scripture || null,
          prompts: Array.isArray(body.prompts) ? body.prompts : [],
          month: body.month,
          planYear: body.planYear,
          updatedAt: now(),
        },
        $setOnInsert: { id: body.id, createdAt: now() },
      },
      { upsert: true },
    );

    return new Response(
      JSON.stringify({ data: { ok: true } }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("POST /api/couple/lessons error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}