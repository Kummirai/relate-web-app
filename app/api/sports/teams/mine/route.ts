import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveUser } from "@/lib/community-auth";
import { getLatestMembership } from "@/lib/club-join";
import { getMyRegistration } from "@/lib/sports-registrations";
import { effectiveClubSlug } from "@/lib/mobile-access";
import {
  cachedTeamsMine,
  type MyTeams,
  type TeamCard,
} from "@/lib/mobile-content-cache";
import { rateLimit, rateLimitHeaders } from "@/lib/public-api/rate-limit";
import { clientIp } from "@/lib/public-api/request";
import {
  publicError,
  publicJson,
  publicOptions,
  publicTooMany,
} from "@/lib/public-api/render";
import { withCpuTiming } from "@/lib/api-timing";

async function loadMyTeams(userId: string): Promise<MyTeams> {
  const db = await getDb();
  const [membership, registration] = await Promise.all([
    getLatestMembership(userId),
    getMyRegistration(userId),
  ]);
  const clubSlug = effectiveClubSlug(membership);
  const teamId =
    registration?.status === "active" && registration.teamId
      ? registration.teamId
      : null;

  if (!clubSlug && !teamId) {
    return { teams: [], clubSlug, teamId };
  }

  const conditions: Record<string, unknown>[] = [];
  if (clubSlug) conditions.push({ $eq: ["$$t.clubSlug", clubSlug] });
  if (teamId) conditions.push({ $eq: ["$$t.id", teamId] });

  const rows = await db
    .collection("sports_config")
    .aggregate([
      { $match: { id: "default" } },
      {
        $project: {
          _id: 0,
          teams: {
            $map: {
              input: {
                $filter: {
                  input: { $ifNull: ["$teams", []] },
                  as: "t",
                  cond: { $or: conditions },
                },
              },
              as: "t",
              in: {
                id: "$$t.id",
                clubSlug: "$$t.clubSlug",
                sport: "$$t.sport",
                name: "$$t.name",
                initials: "$$t.initials",
                tagline: "$$t.tagline",
                logo: "$$t.logo",
              },
            },
          },
        },
      },
    ])
    .toArray();

  const teams: TeamCard[] = (rows[0]?.teams ?? []).map((team: any) => ({
    id: String(team.id ?? ""),
    clubSlug: String(team.clubSlug ?? ""),
    sport: String(team.sport ?? ""),
    name: String(team.name ?? ""),
    initials: String(team.initials ?? ""),
    tagline: String(team.tagline ?? ""),
    logo: String(team.logo ?? ""),
  }));
  return { teams, clubSlug, teamId };
}

async function handleGet(request: NextRequest) {
  try {
    const rl = rateLimit(`sports-teams-mine:${clientIp(request)}`, 30, 60_000);
    if (!rl.ok) return publicTooMany();

    const headers = {
      ...rateLimitHeaders(rl),
      "Cache-Control": "private, no-store",
    };
    const userId = await resolveUser(request);
    if (!userId) {
      return publicJson(
        { data: null },
        { status: 200, maxAge: 0, headers },
      );
    }

    const data = await cachedTeamsMine(userId, () => loadMyTeams(userId));
    return publicJson({ data }, { maxAge: 0, headers });
  } catch (error) {
    console.error("GET /api/sports/teams/mine failed", error);
    return publicError();
  }
}

export const GET = withCpuTiming("sports/teams/mine.GET", handleGet);
export { publicOptions as OPTIONS };
