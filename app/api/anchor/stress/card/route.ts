import { NextRequest } from "next/server";
import {
  anchorStressCardAgreed,
  buildAnchorStressCardSections,
  ensureAnchorStressDefaults,
  getAnchorStressConfig,
  resolveAnchorStressSelf,
  syncAnchorStressCard,
  type AnchorStressCardDoc,
} from "@/lib/anchor-stress";
import { currentSeasonKey } from "@/lib/couple";
import { errorJson, json } from "@/lib/spark-routine";

/** GET /api/anchor/stress/card   My Stress Card, private to the member. */
export async function GET(request: NextRequest) {
  try {
    const resolved = await resolveAnchorStressSelf(request);
    if (!resolved) return errorJson("Sign in to view this card.", 401);
    const { db, me } = resolved;

    await ensureAnchorStressDefaults(db);
    const config = await getAnchorStressConfig(db);
    const season = currentSeasonKey();
    const card = (await syncAnchorStressCard(db, me, season)) as AnchorStressCardDoc | null;
    const sections = await buildAnchorStressCardSections(db, me, season);

    return json({
      data: {
        agreed: anchorStressCardAgreed(card),
        version: card?.version || 1,
        solo: true,
        displayName: config.displayName || "Stress & Wellbeing",
        sections,
      },
    });
  } catch (error) {
    console.error("GET /api/anchor/stress/card error:", error);
    return errorJson("Internal server error", 500);
  }
}
