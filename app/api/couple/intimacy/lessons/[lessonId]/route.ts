import { NextRequest } from "next/server";
import { INTIMACY_CARD, INTIMACY_SKILL, ensureIntimacyDefaults, getIntimacyConfig, intimacyCardAgreed } from "@/lib/intimacy";
import { skillLessonGET, skillLessonPOST, type SkillLessonContext } from "@/lib/skill-lessons";

/** GET  /api/couple/intimacy/lessons/[lessonId]   lesson + couple state
 *  POST /api/couple/intimacy/lessons/[lessonId]   step actions
 */

const context: SkillLessonContext = {
  skill: INTIMACY_SKILL,
  cardId: INTIMACY_CARD,
  sensitive: true,
  routeBase: "/spark/connection",
  notifyType: "spark_connection",
  ensureDefaults: ensureIntimacyDefaults,
  getConfig: getIntimacyConfig,
  cardAgreed: (card: any) => intimacyCardAgreed(card),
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
