import { NextRequest } from "next/server";
import {
  STRESS_CARD,
  STRESS_SKILL,
  ensureStressDefaults,
  getStressConfig,
  stressCardAgreed,
} from "@/lib/stress";
import { skillLessonGET, skillLessonPOST, type SkillLessonContext } from "@/lib/skill-lessons";

/** GET  /api/couple/stress/lessons/[lessonId]   lesson + couple state
 *  POST /api/couple/stress/lessons/[lessonId]   step actions
 */

const context: SkillLessonContext = {
  skill: STRESS_SKILL,
  cardId: STRESS_CARD,
  sensitive: true,
  routeBase: "/spark/stress",
  notifyType: "spark_stress",
  ensureDefaults: ensureStressDefaults,
  getConfig: getStressConfig,
  cardAgreed: (card: any) => stressCardAgreed(card),
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ lessonId: string }> },
) {
  return skillLessonGET(request, params, context);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ lessonId: string }> },
) {
  return skillLessonPOST(request, params, context);
}
