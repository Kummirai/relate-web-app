import { NextRequest } from "next/server";
import {
  ANCHOR_STRESS_CARD,
  ANCHOR_STRESS_SEASON_SUMMARY,
  ANCHOR_STRESS_SKILL,
  anchorStressCardAgreed,
  ensureAnchorStressDefaults,
  getAnchorStressConfig,
  resolveAnchorStressSelf,
} from "@/lib/anchor-stress";
import { skillLessonGET, skillLessonPOST, type SkillLessonContext } from "@/lib/skill-lessons";

/** GET  /api/anchor/stress/lessons/[lessonId]   lesson + my own state
 *  POST /api/anchor/stress/lessons/[lessonId]   step actions
 */

const context: SkillLessonContext = {
  skill: ANCHOR_STRESS_SKILL,
  cardId: ANCHOR_STRESS_CARD,
  sensitive: true,
  routeBase: "/anchor/stress",
  notifyType: "anchor_stress",
  seasonSummaryId: ANCHOR_STRESS_SEASON_SUMMARY,
  ensureDefaults: ensureAnchorStressDefaults,
  getConfig: getAnchorStressConfig,
  cardAgreed: (card: any) => anchorStressCardAgreed(card),
  resolve: resolveAnchorStressSelf as any,
  /** One member works alone: answers mirror onto both sides and nothing is shared. */
  solo: true,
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
