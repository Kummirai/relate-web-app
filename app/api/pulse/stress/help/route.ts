import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import { ensurePulseStressDefaults, getPulseStressConfig } from "@/lib/pulse-stress";
import { errorJson, json } from "@/lib/spark-routine";

const URGENT_NOTE =
  "If you are thinking about harming yourself, please get help right now. Contact emergency services or a crisis line, or tell someone you trust straight away.";

/** GET /api/pulse/stress/help   safety contacts, admin-editable.
 *  Deliberately does not require a linked partner: anyone signed in can reach it.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await resolveSession(request);
    if (!session) return errorJson("Sign in", 401);
    const db = await getDb();
    await ensurePulseStressDefaults(db);
    const config = await getPulseStressConfig(db);
    return json({
      data: {
        message: config.help.message,
        contacts: config.help.contacts || [],
        urgent: URGENT_NOTE,
      },
    });
  } catch (error) {
    console.error("GET /api/pulse/stress/help error:", error);
    return errorJson("Internal server error", 500);
  }
}
