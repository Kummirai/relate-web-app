import { NextRequest } from "next/server";
import {
  acceptPulseStressInvite,
  cancelPulseStressInvite,
  createPulseStressInvite,
  getPulseStressPairState,
  removePulseStressPartner,
  requirePulseStressUser,
} from "@/lib/pulse-stress";
import { errorJson, json } from "@/lib/spark-routine";

/** GET  /api/pulse/stress/partners   the accountability pair and pending codes
 *  POST /api/pulse/stress/partners   create / accept / cancel / remove
 */
export async function GET(request: NextRequest) {
  try {
    const base = await requirePulseStressUser(request);
    if ("response" in base) return base.response;
    const pair = await getPulseStressPairState(base.db, base.user, base.club);
    return json({ data: pair });
  } catch (error) {
    console.error("GET /api/pulse/stress/partners error:", error);
    return errorJson("Internal server error", 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const base = await requirePulseStressUser(request);
    if ("response" in base) return base.response;
    const { db, user, club } = base;
    const me = user._id.toString();

    const body = (await request.json().catch(() => ({}))) as {
      action?: unknown;
      invitationId?: unknown;
      code?: unknown;
    };
    const action = typeof body.action === "string" ? body.action : "";

    if (action === "createInvite") {
      const code = await createPulseStressInvite(db, me, club);
      return json({ data: { ok: true, code } });
    }
    if (action === "acceptInvite") {
      const result = await acceptPulseStressInvite(db, user, String(body.code ?? ""), club);
      return json({ data: { ok: true, ownerName: result.ownerName } });
    }
    if (action === "cancelInvite") {
      await cancelPulseStressInvite(db, me, String(body.invitationId ?? ""), club);
      return json({ data: { ok: true } });
    }
    if (action === "removePartner") {
      await removePulseStressPartner(db, me, club);
      return json({ data: { ok: true } });
    }

    return errorJson("Unknown action", 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not complete that action";
    console.error("POST /api/pulse/stress/partners error:", error);
    return errorJson(message, 400);
  }
}
