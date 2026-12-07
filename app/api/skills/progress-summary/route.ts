import { NextRequest } from "next/server";
import { rateLimit, rateLimitHeaders } from "@/lib/public-api/rate-limit";
import { clientIp } from "@/lib/public-api/request";
import { publicError, publicJson, publicOptions, publicTooMany } from "@/lib/public-api/render";
import { resolveSession, ensureIndexes } from "@/lib/community-auth";
import { getDb } from "@/lib/mongodb";

/**
 * GET /api/skills/progress-summary
 *
 * Counts the club-skills lessons (curriculum modules) the signed-in member has
 * completed. Powers the Home "lessons completed" badge now that the library
 * reading track is gone.
 */
export async function GET(request: NextRequest) {
  try {
    const rl = rateLimit(`skill-summary:${clientIp(request)}`, 60, 60_000);
    if (!rl.ok) return publicTooMany();

    const db = await getDb();
    await ensureIndexes(db);

    const session = await resolveSession(request);
    if (!session) {
      return publicJson(
        { data: { completedLessons: 0, skillsStarted: 0 } },
        { maxAge: 0 },
      );
    }

    const [completedLessons, skillIds] = await Promise.all([
      db
        .collection("module_progress")
        .countDocuments({ userId: session.id, completed: true }),
      db
        .collection("module_progress")
        .distinct("skillId", { userId: session.id, completed: true }),
    ]);

    return publicJson(
      {
        data: {
          completedLessons,
          skillsStarted: Array.isArray(skillIds) ? skillIds.length : 0,
        },
      },
      { maxAge: 0, headers: rateLimitHeaders(rl) },
    );
  } catch (e) {
    console.error("GET /api/skills/progress-summary failed", e);
    return publicError();
  }
}

export { publicOptions as OPTIONS };
