import { NextRequest } from "next/server";
import { rateLimit, rateLimitHeaders } from "@/lib/public-api/rate-limit";
import { clientIp } from "@/lib/public-api/request";
import {
  publicBadRequest,
  publicJson,
  publicTooMany,
} from "@/lib/public-api/render";
import { resolveSession } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";

/**
 * Sprout Tweens Programming Portal — evolving-profile progress.
 *
 * One row per student in Supabase's `portal_progress` holds the approved
 * milestones, quiz best scores, derived XP, daily streak and Master Web Builder
 * badge state. The web learning portal reads it through this route; the Expo
 * companion calls the same RPC with its own session.
 *
 * XP is derived in `portal_xp()`, next to the approval that changes it, so no
 * client can inflate a total and the two rules cannot drift apart.
 */

/** GET /api/programming-portal — the signed-in student's portal progress. */
export async function GET(request: NextRequest) {
  try {
    const rl = rateLimit(`programming-portal-get:${clientIp(request)}`, 60, 60_000);
    if (!rl.ok) return publicTooMany();

    const session = await resolveSession(request);
    if (!session) {
      return publicJson(
        { data: null, error: "Sign in to load your portal progress." },
        { status: 401, maxAge: 0 },
      );
    }

    const data = await supabaseRpc("portal_progress_get", {}, session.id);
    return publicJson(
      { data },
      { maxAge: 0, headers: rateLimitHeaders(rl) },
    );
  } catch (e) {
    console.error("GET /api/programming-portal failed", e);
    return rpcFailureResponse(e, "Failed to load portal progress");
  }
}

/**
 * POST /api/programming-portal — disabled for students.
 *
 * Blueprint §4: progression is admin-verified. Milestones are approved by an
 * instructor via POST /api/admin/programming-portal, so the student route no
 * longer accepts milestone, quiz or badge writes.
 */
export async function POST(request: NextRequest) {
  const rl = rateLimit(`programming-portal-post:${clientIp(request)}`, 40, 60_000);
  if (!rl.ok) return publicTooMany();

  return publicJson(
    {
      error:
        "Your instructor approves milestones — progress updates automatically once they sign off.",
    },
    { status: 403, maxAge: 0, headers: rateLimitHeaders(rl) },
  );
}
