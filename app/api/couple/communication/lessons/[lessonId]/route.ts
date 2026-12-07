import { NextRequest } from "next/server";
import {
  COMMUNICATION_CARD,
  COMMUNICATION_SKILL,
  cardAgreed,
  ensureCommunicationDefaults,
  getCommunicationConfig,
} from "@/lib/communication";
import { skillLessonGET, skillLessonPOST, type SkillLessonContext } from "@/lib/skill-lessons";

/** GET  /api/couple/communication/lessons/[lessonId]   lesson + couple state
 *  POST /api/couple/communication/lessons/[lessonId]   step actions
 */

const context: SkillLessonContext = {
  skill: COMMUNICATION_SKILL,
  cardId: COMMUNICATION_CARD,
  sensitive: false,
  routeBase: "/spark/communication",
  notifyType: "spark_communication",
  ensureDefaults: ensureCommunicationDefaults,
  getConfig: getCommunicationConfig,
  cardAgreed: (card: any) => cardAgreed(card),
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
