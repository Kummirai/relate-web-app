import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import { ensureStressDefaults, getStressConfig } from "@/lib/stress";
import { errorJson, json } from "@/lib/spark-routine";

const URGENT_NOTE =
  "If you are thinking about harming yourself, please get help right now. Contact emergency services or a crisis line, or tell someone you trust straight away.";

/** GET /api/couple/stress/help   safety contacts, admin-editable.
 *  Deliberately does not require a linked couple: anyone signed in can reach it.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await resolveSession(request);
    if (!session) return errorJson("Sign in", 401);
    const db = await getDb();
    await ensureStressDefaults(db);
    const config = await getStressConfig(db);
    return json({
      data: {
        message: config.help.message,
        contacts: config.help.contacts || [],
        urgent: URGENT_NOTE,
      },
    });
  } catch (error) {
    console.error("GET /api/couple/stress/help error:", error);
    return errorJson("Internal server error", 500);
  }
}
