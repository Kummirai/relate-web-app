import type { NextRequest } from "next/server";
import { findUserById, resolveSession } from "./community-auth";
import { getDb } from "./mongodb";
import { getLatestMembership } from "./club-join";

export type AccessScope = "all" | "relate" | `club:${string}`;

export type AccessContext = {
  userId: string | null;
  isAdmin: boolean;
  membershipClubSlug: string | null;
  clubSlug: string | null;
  scope: AccessScope;
};

export function sproutClassSlugForAge(age: unknown): string | null {
  const n = Math.trunc(Number(age));
  if (!Number.isInteger(n)) return null;
  if (n >= 6 && n <= 8) return "sprout-kids";
  if (n >= 9 && n <= 12) return "sprout-tweens";
  if (n >= 13 && n <= 16) return "sprout-teens";
  return null;
}

export function effectiveClubSlug(membership: any): string | null {
  const slug = typeof membership?.clubSlug === "string" ? membership.clubSlug : null;
  if (!slug) return null;
  if (slug !== "sprout") return slug;
  return sproutClassSlugForAge(membership?.age) ?? slug;
}

export async function resolveAccessContext(request: NextRequest): Promise<AccessContext> {
  const session = await resolveSession(request);
  if (!session) {
    return {
      userId: null,
      isAdmin: false,
      membershipClubSlug: null,
      clubSlug: null,
      scope: "relate",
    };
  }

  const db = await getDb();
  const [user, membership] = await Promise.all([
    findUserById(db, session.id),
    getLatestMembership(session.id),
  ]);
  const membershipClubSlug = effectiveClubSlug(membership);

  if (user?.role === "admin") {
    return {
      userId: session.id,
      isAdmin: true,
      membershipClubSlug,
      clubSlug: null,
      scope: "all",
    };
  }

  const usable = Boolean(membershipClubSlug) && membership?.status !== "graduated";
  return {
    userId: session.id,
    isAdmin: false,
    membershipClubSlug,
    clubSlug: usable ? membershipClubSlug : null,
    scope: usable ? `club:${membershipClubSlug}` : "relate",
  };
}

export function publicationAccessConditions(
  clubSlug: string | null,
): Record<string, unknown>[] {
  const relate = {
    clubSlug: { $exists: false },
    $or: [{ kind: "magazine", tags: "RELATE" }, { kind: "bulletin" }],
  };
  if (!clubSlug) return [relate];
  return [relate, { clubSlug }, { kind: "magazine", tags: clubSlug.toUpperCase() }];
}
