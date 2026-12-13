import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import { ensureAnchorStressDefaults, getAnchorStressConfig } from "@/lib/anchor-stress";
import { errorJson, json } from "@/lib/spark-routine";

const URGENT_NOTE =
  "If you are thinking about harming yourself, or you are afraid for your children, please get help right now. Contact emergency services or a crisis line, or tell someone you trust straight away.";

/**
 * GET /api/anchor/stress/help   safety contacts, admin-editable.
 * Deliberately open to any signed-in member: no lesson progress is required.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await resolveSession(request);
    if (!session) return errorJson("Sign in", 401);
    const db = await getDb();
    await ensureAnchorStressDefaults(db);
    const config = await getAnchorStressConfig(db);
    return json({
      data: {
        message: config.help.message,
        contacts: config.help.contacts || [],
        urgent: URGENT_NOTE,
      },
    });
  } catch (error) {
    console.error("GET /api/anchor/stress/help error:", error);
    return errorJson("Internal server error", 500);
  }
}
