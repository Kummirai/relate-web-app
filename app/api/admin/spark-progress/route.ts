import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/community-auth";
import {
  COUPLES_COLLECTION,
  COUPLE_STATUS,
  LESSON_PROGRESS_COLLECTION,
  LESSON_STATUS,
  VISION_COLLECTION,
  COUPLE_GOAL_COLLECTION,
  currentSeasonKey,
} from "@/lib/couple";

/**
 * GET /api/admin/spark-progress
 * Completion status only — never any couple's answers, vision text or goal.
 */

export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return new Response(JSON.stringify({ error: "Admin access required" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    const db = await getDb();
    const { searchParams } = new URL(request.url);
    const season = String(searchParams.get("season") || "").trim() || currentSeasonKey();

    const [couples, lesson1, lesson2, visionAgreed, goalAgreed] = await Promise.all([
      db.collection(COUPLES_COLLECTION).countDocuments({ status: COUPLE_STATUS.LINKED }),
      db.collection(LESSON_PROGRESS_COLLECTION).countDocuments({
        lessonId: "lesson-1",
        season,
        status: LESSON_STATUS.COMPLETED,
      }),
      db.collection(LESSON_PROGRESS_COLLECTION).countDocuments({
        lessonId: "lesson-2",
        season,
        status: LESSON_STATUS.COMPLETED,
      }),
      db.collection(VISION_COLLECTION).countDocuments({
        agreedByA: true,
        agreedByB: true,
        statement: { $type: "string", $ne: "" },
      }),
      db.collection(COUPLE_GOAL_COLLECTION).countDocuments({ status: "agreed" }),
    ]);

    return new Response(
      JSON.stringify({
        data: {
          season,
          linkedCouples: couples,
          lesson1Completed: lesson1,
          lesson2Completed: lesson2,
          visionAgreed,
          goalAgreed,
        },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("GET /api/admin/spark-progress error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}
