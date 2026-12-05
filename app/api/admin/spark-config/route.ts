import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/community-auth";
import {
  GOAL_MENU_COLLECTION,
  LESSON_CONTENT_COLLECTION,
  MILESTONE_CONFIG_COLLECTION,
  SEASON_CALENDAR_COLLECTION,
  now,
} from "@/lib/couple";
import { GUIDING_WORDS_COLLECTION, ensureSparkDefaults } from "@/lib/spark-content";

/**
 * GET  /api/admin/spark-config   everything an admin can edit for Spark Club
 * POST /api/admin/spark-config   update one config area
 *
 * Completion status reporting for admins lives in /api/admin/spark-progress.
 * This route never exposes a couple's answers, vision or goal content.
 */

const jsonHeaders = { "Content-Type": "application/json" };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) return json({ error: "Admin access required" }, 403);

    const db = await getDb();
    await ensureSparkDefaults(db);

    const [lessons, guidingWords, goalMenu, milestones, season] = await Promise.all([
      db.collection(LESSON_CONTENT_COLLECTION).find({}).sort({ month: 1 }).toArray(),
      db.collection(GUIDING_WORDS_COLLECTION).findOne({ _id: "guiding_words" as any }),
      db.collection(GOAL_MENU_COLLECTION).findOne({ _id: "goal_menu" as any }),
      db.collection(MILESTONE_CONFIG_COLLECTION).findOne({ _id: "milestone_config" as any }),
      db.collection(SEASON_CALENDAR_COLLECTION).findOne({ _id: "season_calendar" as any }),
    ]);

    return json({
      data: {
        lessons: lessons.map((lesson) => ({
          id: lesson.id,
          title: lesson.title,
          text: lesson.text,
          sources: lesson.sources || [],
          scripture: lesson.scripture || null,
          prompts: lesson.prompts || [],
          month: lesson.month,
          planYear: lesson.planYear,
        })),
        guidingWords: guidingWords?.words || [],
        goalMenu: goalMenu?.items || [],
        milestones: milestones?.phases || [],
        season: season?.activities || [],
      },
    });
  } catch (error) {
    console.error("GET /api/admin/spark-config error:", error);
    return json({ error: "Internal server error" }, 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) return json({ error: "Admin access required" }, 403);

    const db = await getDb();
    const body = (await request.json().catch(() => ({}))) as Record<string, any>;
    const kind = String(body.kind || "").trim();
    const updatedAt = now();

    if (kind === "guiding_words") {
      const words = Array.isArray(body.words)
        ? [...new Set(body.words.map((word: unknown) => String(word).trim()).filter(Boolean))]
        : [];
      if (words.length < 3) return json({ error: "Provide at least 3 guiding words" }, 400);
      await db.collection(GUIDING_WORDS_COLLECTION).updateOne(
        { _id: "guiding_words" as any },
        { $set: { words, updatedAt }, $setOnInsert: { createdAt: updatedAt } },
        { upsert: true },
      );
      return json({ data: { ok: true, words } });
    }

    if (kind === "goal_menu") {
      const items = Array.isArray(body.items)
        ? body.items
            .map((item: any) => ({
              id: String(item?.id || "").trim(),
              title: String(item?.title || "").trim(),
              description: String(item?.description || "").trim(),
            }))
            .filter((item: any) => item.id && item.title)
        : [];
      const ids = new Set(items.map((item: any) => item.id));
      if (items.length < 1) return json({ error: "Provide at least one goal option" }, 400);
      if (ids.size !== items.length) return json({ error: "Goal option ids must be unique" }, 400);
      await db.collection(GOAL_MENU_COLLECTION).updateOne(
        { _id: "goal_menu" as any },
        { $set: { items, updatedAt }, $setOnInsert: { createdAt: updatedAt } },
        { upsert: true },
      );
      return json({ data: { ok: true, items } });
    }

    if (kind === "milestones") {
      const phases = Array.isArray(body.phases)
        ? body.phases
            .map((phase: any) => ({
              phase: Number(phase?.phase),
              name: String(phase?.name || "").trim(),
              endsYear: Number(phase?.endsYear),
              share: Number(phase?.share),
            }))
            .filter(
              (phase: any) =>
                Number.isFinite(phase.phase) &&
                phase.name &&
                Number.isFinite(phase.endsYear) &&
                Number.isFinite(phase.share),
            )
        : [];
      if (phases.length < 1) return json({ error: "Provide at least one milestone" }, 400);
      await db.collection(MILESTONE_CONFIG_COLLECTION).updateOne(
        { _id: "milestone_config" as any },
        { $set: { phases, updatedAt }, $setOnInsert: { createdAt: updatedAt } },
        { upsert: true },
      );
      return json({ data: { ok: true, phases } });
    }

    if (kind === "season") {
      const activities = Array.isArray(body.activities)
        ? body.activities
            .map((entry: any) => ({
              month: Number(entry?.month),
              activity: String(entry?.activity || "").trim(),
            }))
            .filter(
              (entry: any) =>
                Number.isInteger(entry.month) && entry.month >= 1 && entry.month <= 12 && entry.activity,
            )
        : [];
      if (!activities.length) return json({ error: "Provide the season calendar" }, 400);
      await db.collection(SEASON_CALENDAR_COLLECTION).updateOne(
        { _id: "season_calendar" as any },
        { $set: { activities, updatedAt }, $setOnInsert: { createdAt: updatedAt } },
        { upsert: true },
      );
      return json({ data: { ok: true, activities } });
    }

    if (kind === "lesson") {
      const lesson = body.lesson || {};
      const id = String(lesson.id || "").trim();
      if (!id || typeof lesson.title !== "string" || typeof lesson.text !== "string") {
        return json({ error: "id, title and text are required" }, 400);
      }
      await db.collection(LESSON_CONTENT_COLLECTION).updateOne(
        { id },
        {
          $set: {
            title: lesson.title,
            text: lesson.text,
            sources: Array.isArray(lesson.sources) ? lesson.sources : [],
            scripture: lesson.scripture || null,
            prompts: Array.isArray(lesson.prompts) ? lesson.prompts : [],
            month: Number(lesson.month) || undefined,
            planYear: Number(lesson.planYear) || undefined,
            updatedAt,
          },
          $setOnInsert: { id, createdAt: updatedAt },
        },
        { upsert: true },
      );
      return json({ data: { ok: true } });
    }

    return json({ error: "Unknown config kind" }, 400);
  } catch (error) {
    console.error("POST /api/admin/spark-config error:", error);
    return json({ error: "Internal server error" }, 500);
  }
}
