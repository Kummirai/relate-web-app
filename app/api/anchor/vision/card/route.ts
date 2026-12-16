import { NextRequest } from "next/server";
import {
  anchorVisionCardAgreed,
  buildAnchorVisionCardSections,
  ensureAnchorVisionDefaults,
  getAnchorVisionConfig,
  resolveAnchorVisionSelf,
  syncAnchorVisionCard,
  type AnchorVisionCardDoc,
} from "@/lib/anchor-vision";
import { currentSeasonKey } from "@/lib/couple";
import { errorJson, json } from "@/lib/spark-routine";

/** GET /api/anchor/vision/card   My Family Plan card, private to the member. */
export async function GET(request: NextRequest) {
  try {
    const resolved = await resolveAnchorVisionSelf(request);
    if (!resolved) return errorJson("Sign in to view this card.", 401);
    const { db, me } = resolved;

    await ensureAnchorVisionDefaults(db);
    const config = await getAnchorVisionConfig(db);
    const season = currentSeasonKey();
    const card = (await syncAnchorVisionCard(db, me, season)) as AnchorVisionCardDoc | null;
    const sections = await buildAnchorVisionCardSections(db, me, season);

    return json({
      data: {
        agreed: anchorVisionCardAgreed(card),
        version: card?.version || 1,
        solo: true,
        displayName: config.displayName || "My Family Vision",
        sections,
      },
    });
  } catch (error) {
    console.error("GET /api/anchor/vision/card error:", error);
    return errorJson("Internal server error", 500);
  }
}
