import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import { ensureAnchorVisionDefaults, getAnchorVisionConfig } from "@/lib/anchor-vision";
import { errorJson, json } from "@/lib/spark-routine";

const URGENT_NOTE =
  "If you cannot cover your children's basic needs, or you are afraid of someone who demands money from you, please get help right now. Contact emergency services or a crisis line, speak to a club leader, or ask the court clerk or Legal Aid South Africa about protection orders. Tell someone you trust straight away.";

/**
 * GET /api/anchor/vision/help   safety contacts, admin-editable.
 * Deliberately open to any signed-in member: no lesson progress is required, and a
 * member in financial or domestic trouble must reach this without finishing a lesson.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await resolveSession(request);
    if (!session) return errorJson("Sign in", 401);
    const db = await getDb();
    await ensureAnchorVisionDefaults(db);
    const config = await getAnchorVisionConfig(db);
    return json({
      data: {
        message: config.help.message,
        contacts: config.help.contacts || [],
        urgent: URGENT_NOTE,
      },
    });
  } catch (error) {
    console.error("GET /api/anchor/vision/help error:", error);
    return errorJson("Internal server error", 500);
  }
}
