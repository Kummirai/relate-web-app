import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import { ensureCommunicationDefaults, getCommunicationConfig } from "@/lib/communication";
import { errorJson, json } from "@/lib/spark-routine";

/** GET /api/couple/communication/help   safety contacts, admin-editable.
 *  Deliberately does not require a linked couple: anyone signed in can reach it.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await resolveSession(request);
    if (!session) return errorJson("Sign in", 401);
    const db = await getDb();
    await ensureCommunicationDefaults(db);
    const config = await getCommunicationConfig(db);
    return json({
      data: {
        message: config.help.message,
        contacts: config.help.contacts || [],
      },
    });
  } catch (error) {
    console.error("GET /api/couple/communication/help error:", error);
    return errorJson("Internal server error", 500);
  }
}
