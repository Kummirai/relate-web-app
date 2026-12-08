import { NextRequest } from "next/server";
import {
  acceptPulseNetworkInvite,
  cancelPulseNetworkInvite,
  createPulseNetworkInvite,
  getPulseNetworkPairState,
  removePulseNetworkPartner,
  requirePulseNetworkUser,
} from "@/lib/pulse-network";
import { errorJson, json } from "@/lib/spark-routine";

/** GET  /api/pulse/network/partners   the club-wide Pulse accountability pair
 *  POST /api/pulse/network/partners   create / accept / cancel / remove
 *  Pairing once covers every Pulse skill — same partner, one pairing.
 */
export async function GET(request: NextRequest) {
  try {
    const base = await requirePulseNetworkUser(request);
    if ("response" in base) return base.response;
    const pair = await getPulseNetworkPairState(base.db, base.user, base.club);
    return json({ data: pair });
  } catch (error) {
    console.error("GET /api/pulse/network/partners error:", error);
    return errorJson("Internal server error", 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const base = await requirePulseNetworkUser(request);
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
      const code = await createPulseNetworkInvite(db, me, club);
      return json({ data: { ok: true, code } });
    }
    if (action === "acceptInvite") {
      const result = await acceptPulseNetworkInvite(db, user, String(body.code ?? ""), club);
      return json({ data: { ok: true, ownerName: result.ownerName } });
    }
    if (action === "cancelInvite") {
      await cancelPulseNetworkInvite(db, me, String(body.invitationId ?? ""), club);
      return json({ data: { ok: true } });
    }
    if (action === "removePartner") {
      await removePulseNetworkPartner(db, me, club);
      return json({ data: { ok: true } });
    }

    return errorJson("Unknown action", 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not complete that action";
    console.error("POST /api/pulse/network/partners error:", error);
    return errorJson(message, 400);
  }
}
