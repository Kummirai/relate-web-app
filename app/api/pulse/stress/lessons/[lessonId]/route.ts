import { NextRequest } from "next/server";
import {
  PULSE_STRESS_CARD,
  PULSE_STRESS_SEASON_SUMMARY,
  PULSE_STRESS_SKILL,
  ensurePulseStressDefaults,
  getPulseStressConfig,
  pulseStressCardAgreed,
  resolvePulseStressPair,
} from "@/lib/pulse-stress";
import { skillLessonGET, skillLessonPOST, type SkillLessonContext } from "@/lib/skill-lessons";

/** GET  /api/pulse/stress/lessons/[lessonId]   lesson + pair state
 *  POST /api/pulse/stress/lessons/[lessonId]   step actions
 */

const context: SkillLessonContext = {
  skill: PULSE_STRESS_SKILL,
  cardId: PULSE_STRESS_CARD,
  sensitive: true,
  routeBase: "/pulse/stress",
  primeRouteBase: "/prime/stress",
  notifyType: "pulse_stress",
  seasonSummaryId: PULSE_STRESS_SEASON_SUMMARY,
  ensureDefaults: ensurePulseStressDefaults,
  getConfig: getPulseStressConfig,
  cardAgreed: (card: any) => pulseStressCardAgreed(card),
  resolve: resolvePulseStressPair as any,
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
