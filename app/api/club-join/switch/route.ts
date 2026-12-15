import { NextRequest } from "next/server";
import { rateLimit, rateLimitHeaders } from "@/lib/public-api/rate-limit";
import { clientIp } from "@/lib/public-api/request";
import {
  publicError,
  publicJson,
  publicOptions,
  publicTooMany,
} from "@/lib/public-api/render";
import { executeClubSwitch, previewClubSwitch } from "@/lib/club-switch";
import { resolveUser } from "@/lib/community-auth";
import { withCpuTiming } from "@/lib/api-timing";

/**
 * Changing clubs.
 *
 * GET  /api/club-join/switch → the exact loss inventory for the signed-in
 *      member. Counts only — nothing is deleted, so the app can show it first.
 * POST /api/club-join/switch → { confirmClub: "<slug from the preview>" }
 *      retires the active membership and clears everything built on it. The
 *      member then registers for the new club through the normal /api/club-join
 *      form, which issues the new membership ID.
 */

function errorStatus(e: any): number {
  return typeof e?.status === "number" ? e.status : 500;
}

async function handleGet(request: NextRequest) {
  try {
    const rl = rateLimit(`club-switch-preview:${clientIp(request)}`, 15, 60_000);
    if (!rl.ok) return publicTooMany();

    const userId = await resolveUser(request);
    if (!userId) {
      return publicJson({ error: "Sign in to change club." }, { status: 401, maxAge: 0 });
    }

    const preview = await previewClubSwitch(userId);
    return publicJson(preview, { maxAge: 0, headers: rateLimitHeaders(rl) });
  } catch (e: any) {
    const status = errorStatus(e);
    if (status < 500) {
      return publicJson({ error: e?.message || "Bad request" }, { status, maxAge: 0 });
    }
    console.error("GET /api/club-join/switch failed", e);
    return publicError();
  }
}

async function handlePost(request: NextRequest) {
  try {
    const rl = rateLimit(`club-switch:${clientIp(request)}`, 3, 5 * 60_000);
    if (!rl.ok) return publicTooMany();

    const userId = await resolveUser(request);
    if (!userId) {
      return publicJson({ error: "Sign in to change club." }, { status: 401, maxAge: 0 });
    }

    const body = (await request.json().catch(() => ({}))) as { confirmClub?: string };
    const result = await executeClubSwitch(userId, String(body?.confirmClub ?? ""));
    return publicJson(result, { maxAge: 0, headers: rateLimitHeaders(rl) });
  } catch (e: any) {
    const status = errorStatus(e);
    if (status < 500) {
      return publicJson({ error: e?.message || "Bad request" }, { status, maxAge: 0 });
    }
    console.error("POST /api/club-join/switch failed", e);
    return publicError();
  }
}

export const GET = withCpuTiming("club-join/switch.GET", handleGet);
export const POST = withCpuTiming("club-join/switch.POST", handlePost);
export { publicOptions as OPTIONS };
