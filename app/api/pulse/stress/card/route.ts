import { NextRequest } from "next/server";
import {
  buildPulseStressCardSections,
  ensurePulseStressDefaults,
  pulseStressCardAgreed,
  resolvePulseStressPair,
  syncPulseStressCard,
  type PulseStressCardDoc,
} from "@/lib/pulse-stress";
import { currentSeasonKey, resolveUserDoc, userDisplayName } from "@/lib/couple";
import { errorJson, json } from "@/lib/spark-routine";

/** GET /api/pulse/stress/card   Our Stress Card, perspective-resolved. */
export async function GET(request: NextRequest) {
  try {
    const resolved = await resolvePulseStressPair(request);
    if (!resolved) return errorJson("Link an accountability partner to see this card.", 401);
    const { db, coupleId, iAmA, spouseId } = resolved;

    await ensurePulseStressDefaults(db);
    const season = currentSeasonKey();
    const card = (await syncPulseStressCard(db, coupleId, season)) as PulseStressCardDoc | null;
    const sections = await buildPulseStressCardSections(db, coupleId, season, iAmA);
    const partnerDoc = await resolveUserDoc(db, spouseId);

    return json({
      data: {
        agreed: pulseStressCardAgreed(card),
        version: card?.version || 1,
        spouseName: partnerDoc ? userDisplayName(partnerDoc) : "Your partner",
        displayName: "Stress & Wellbeing",
        sections,
      },
    });
  } catch (error) {
    console.error("GET /api/pulse/stress/card error:", error);
    return errorJson("Internal server error", 500);
  }
}
