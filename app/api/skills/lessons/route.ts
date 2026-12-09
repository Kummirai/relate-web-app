import { NextRequest } from "next/server";
import type { Db } from "mongodb";
import { getDb } from "@/lib/mongodb";
import {
  publicBadRequest,
  publicError,
  publicJson,
  publicOptions,
  publicTooMany,
} from "@/lib/public-api/render";
import { rateLimit, rateLimitHeaders } from "@/lib/public-api/rate-limit";
import { clientIp } from "@/lib/public-api/request";
import { withCpuTiming } from "@/lib/api-timing";
import type { CommConfig } from "@/lib/communication";
import { getPulseNetworkConfig } from "@/lib/pulse-network";
import { getPulseStressConfig } from "@/lib/pulse-stress";
import { getIntimacyConfig } from "@/lib/intimacy";
import { getStressConfig } from "@/lib/stress";

/**
 * Public lesson outline for a skill. Prime runs the Pulse flows, so both club
 * ids resolve to the same config. Skills without a lesson engine return an
 * empty list rather than an error — the caller falls back to the level
 * framework.
 */
const LESSON_CONFIGS: Record<string, (db: Db) => Promise<CommConfig>> = {
  pulse_networking: getPulseNetworkConfig,
  prime_networking: getPulseNetworkConfig,
  pulse_stress_wellbeing: getPulseStressConfig,
  prime_stress_wellbeing: getPulseStressConfig,
  "intimacy-connection": getIntimacyConfig,
  "stress-wellbeing": getStressConfig,
};

async function handleGet(request: NextRequest) {
  try {
    const rl = rateLimit(`skill-lessons:${clientIp(request)}`, 60);
    if (!rl.ok) return publicTooMany();

    const skillId = request.nextUrl.searchParams.get("skill")?.trim() || "";
    if (!/^[a-z0-9_-]{1,60}$/i.test(skillId)) {
      return publicBadRequest("skill is required");
    }

    const load = LESSON_CONFIGS[skillId.toLowerCase()];
    if (!load) {
      return publicJson(
        { skill: skillId, lessons: [] },
        { headers: rateLimitHeaders(rl) },
      );
    }

    const db = await getDb();
    const config = await load(db);

    // Outline only: no reading blocks, sources, steps, card sections or any
    // member state.
    const lessons = (config.lessons ?? [])
      .map((lesson) => ({
        order: lesson.order,
        month: lesson.month,
        title: lesson.title,
        status: lesson.status,
        task: lesson.task
          ? { title: lesson.task.title, instruction: lesson.task.instruction }
          : null,
      }))
      .sort((a, b) => a.order - b.order);

    return publicJson(
      { skill: skillId, lessons },
      { headers: rateLimitHeaders(rl) },
    );
  } catch (error) {
    console.error("GET /api/skills/lessons failed", error);
    return publicError();
  }
}

export const GET = withCpuTiming("skills.lessons.GET", handleGet);
export { publicOptions as OPTIONS };
