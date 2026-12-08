import { NextRequest } from "next/server";
import {
  buildPulseNetworkCardSections,
  ensurePulseNetworkDefaults,
  pulseNetworkCardAgreed,
  resolvePulseNetworkPair,
  syncPulseNetworkCard,
  type PulseNetworkCardDoc,
} from "@/lib/pulse-network";
import { currentSeasonKey, resolveUserDoc, userDisplayName } from "@/lib/couple";
import { errorJson, json } from "@/lib/spark-routine";

/** GET /api/pulse/network/card   Our Network Card, perspective-resolved. */
export async function GET(request: NextRequest) {
  try {
    const resolved = await resolvePulseNetworkPair(request);
    if (!resolved) return errorJson("Link an accountability partner to see this card.", 401);
    const { db, coupleId, iAmA, spouseId } = resolved;

    await ensurePulseNetworkDefaults(db);
    const season = currentSeasonKey();
    const card = (await syncPulseNetworkCard(db, coupleId, season)) as PulseNetworkCardDoc | null;
    const sections = await buildPulseNetworkCardSections(db, coupleId, season, iAmA);
    const partnerDoc = await resolveUserDoc(db, spouseId);

    return json({
      data: {
        agreed: pulseNetworkCardAgreed(card),
        version: card?.version || 1,
        spouseName: partnerDoc ? userDisplayName(partnerDoc) : "Your partner",
        displayName: "Networking",
        sections,
      },
    });
  } catch (error) {
    console.error("GET /api/pulse/network/card error:", error);
    return errorJson("Internal server error", 500);
  }
}
