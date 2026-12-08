import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import { ensurePulseNetworkDefaults, getPulseNetworkConfig } from "@/lib/pulse-network";
import { errorJson, json } from "@/lib/spark-routine";

/** GET /api/pulse/network/help   what the skill is for and what it is not.
 *  Deliberately does not require a linked partner: anyone signed in can reach it.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await resolveSession(request);
    if (!session) return errorJson("Sign in", 401);
    const db = await getDb();
    await ensurePulseNetworkDefaults(db);
    const config = await getPulseNetworkConfig(db);
    return json({
      data: {
        message: config.help.message,
        contacts: config.help.contacts || [],
      },
    });
  } catch (error) {
    console.error("GET /api/pulse/network/help error:", error);
    return errorJson("Internal server error", 500);
  }
}
