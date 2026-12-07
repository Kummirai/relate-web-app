import { NextRequest } from "next/server";
import {
  buildStressCardSections,
  ensureStressDefaults,
  stressCardAgreed,
  syncStressCardFromAnswers,
  type StressCardDoc,
} from "@/lib/stress";
import { currentSeasonKey, resolveUserDoc, userDisplayName } from "@/lib/couple";
import { errorJson, json, requireSparkCouple } from "@/lib/spark-routine";

/**
 * GET /api/couple/stress/card   Our Stress Card, perspective-resolved.
 * Fields are edited in their lessons: individual answers by their owner,
 * shared answers only through a mutual agreement.
 */
export async function GET(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA, spouseId } = resolved;

    await ensureStressDefaults(db);
    const season = currentSeasonKey();
    const card = (await syncStressCardFromAnswers(db, coupleId, season)) as StressCardDoc | null;
    const sections = await buildStressCardSections(db, coupleId, season, iAmA);
    const spouseDoc = await resolveUserDoc(db, spouseId);

    return json({
      data: {
        agreed: stressCardAgreed(card),
        version: card?.version || 1,
        spouseName: spouseDoc ? userDisplayName(spouseDoc) : "Spouse",
        displayName: "Stress",
        sections,
      },
    });
  } catch (error) {
    console.error("GET /api/couple/stress/card error:", error);
    return errorJson("Internal server error", 500);
  }
}
