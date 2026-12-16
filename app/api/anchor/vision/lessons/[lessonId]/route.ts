import { NextRequest } from "next/server";
import {
  ANCHOR_VISION_CARD,
  ANCHOR_VISION_SEASON_SUMMARY,
  ANCHOR_VISION_SKILL,
  anchorVisionCardAgreed,
  ensureAnchorVisionDefaults,
  getAnchorVisionConfig,
  resolveAnchorVisionSelf,
} from "@/lib/anchor-vision";
import { skillLessonGET, skillLessonPOST, type SkillLessonContext } from "@/lib/skill-lessons";

/** GET  /api/anchor/vision/lessons/[lessonId]   lesson + my own state
 *  POST /api/anchor/vision/lessons/[lessonId]   step actions
 */

const context: SkillLessonContext = {
  skill: ANCHOR_VISION_SKILL,
  cardId: ANCHOR_VISION_CARD,
  sensitive: true,
  routeBase: "/anchor/vision",
  notifyType: "anchor_vision",
  seasonSummaryId: ANCHOR_VISION_SEASON_SUMMARY,
  ensureDefaults: ensureAnchorVisionDefaults,
  getConfig: getAnchorVisionConfig,
  cardAgreed: (card: any) => anchorVisionCardAgreed(card),
  resolve: resolveAnchorVisionSelf as any,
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
