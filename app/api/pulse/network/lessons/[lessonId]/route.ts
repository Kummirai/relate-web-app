import { NextRequest } from "next/server";
import {
  PULSE_NETWORK_CARD,
  PULSE_NETWORK_SEASON_SUMMARY,
  PULSE_NETWORK_SKILL,
  ensurePulseNetworkDefaults,
  getPulseNetworkConfig,
  pulseNetworkCardAgreed,
  resolvePulseNetworkPair,
} from "@/lib/pulse-network";
import { skillLessonGET, skillLessonPOST, type SkillLessonContext } from "@/lib/skill-lessons";

/** GET  /api/pulse/network/lessons/[lessonId]   lesson + pair state
 *  POST /api/pulse/network/lessons/[lessonId]   step actions
 */

const context: SkillLessonContext = {
  skill: PULSE_NETWORK_SKILL,
  cardId: PULSE_NETWORK_CARD,
  sensitive: true,
  routeBase: "/pulse/network",
  primeRouteBase: "/prime/network",
  notifyType: "pulse_network",
  seasonSummaryId: PULSE_NETWORK_SEASON_SUMMARY,
  ensureDefaults: ensurePulseNetworkDefaults,
  getConfig: getPulseNetworkConfig,
  cardAgreed: (card: any) => pulseNetworkCardAgreed(card),
  resolve: resolvePulseNetworkPair as any,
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
