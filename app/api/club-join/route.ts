import { NextRequest } from "next/server";
import { rateLimit, rateLimitHeaders } from "@/lib/public-api/rate-limit";
import { clientIp } from "@/lib/public-api/request";
import {
  publicBadRequest,
  publicError,
  publicJson,
  publicOptions,
  publicTooMany,
} from "@/lib/public-api/render";
import { createClubJoinApplication, type ClubJoinInput } from "@/lib/club-join";
import { resolveUser } from "@/lib/community-auth";
import { getDb } from "@/lib/mongodb";
import { notifyAdmins } from "@/lib/inapp-notify";
import { clearTeamsMineCache } from "@/lib/mobile-content-cache";

function errorStatus(e: any): number {
  return typeof e?.status === "number" ? e.status : 500;
}

/**
 * POST /api/club-join
 *   { clubSlug, name, age, phone, conduct: { alcohol, smoking, drugs, sexualActivity? }, commitmentAccepted, ... }
 *   → stores an active membership record (no approval step).
 *   Requires a signed-in account; the session user is stamped on the record.
 */
export async function POST(request: NextRequest) {
  try {
    const rl = rateLimit(`club-join:${clientIp(request)}`, 3, 60_000);
    if (!rl.ok) {
      return publicTooMany();
    }

    const userId = await resolveUser(request);
    if (!userId) {
      return publicJson(
        { error: "Sign in to join a club or team." },
        { status: 401, maxAge: 0 },
      );
    }

    const body = (await request.json().catch(() => ({}))) as ClubJoinInput;

    const created = await createClubJoinApplication({ ...body, userId });
    clearTeamsMineCache(userId);

    // Let the chaplaincy team know a new application landed. Best-effort:
    // never block the applicant on notification delivery.
    getDb()
      .then((db) =>
        notifyAdmins(db, {
          type: "club_join",
          title: "New member joined",
          body: `${body.name} joined ${body.clubName || body.clubSlug}${body.teamName ? ` — ${body.teamName}` : ""}.`,
          data: { applicationId: created.id },
        }),
      )
      .catch((e) => console.error("[club-join] notifyAdmins failed:", e));

    return publicJson(
      created,
      { maxAge: 0, headers: rateLimitHeaders(rl) },
    );
  } catch (e: any) {
    console.error("POST /api/club-join failed", e);
    const status = errorStatus(e);
    if (status < 500) {
      return publicJson(
        { error: e?.message || "Bad request" },
        { status, maxAge: 0 },
      );
    }
    return publicError();
  }
}

export { publicOptions as OPTIONS };