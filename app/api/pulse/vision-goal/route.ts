import { NextRequest } from "next/server";
import { randomInt } from "node:crypto";
import { MongoServerError, ObjectId } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import {
  normalizeInviteCode,
  now,
  resolveUserDoc,
} from "@/lib/couple";
import { getLatestMembership } from "@/lib/club-join";
import { clientIp } from "@/lib/public-api/request";
import { rateLimit, rateLimitHeaders } from "@/lib/public-api/rate-limit";

const PLAN_COLLECTION = "pulse_vision_goal";
const LINK_COLLECTION = "pulse_accountability_links";
const INVITE_DAYS = 7;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

let indexesReady: Promise<void> | null = null;

function addThreeYears(date: Date) {
  const year = date.getUTCFullYear() + 3;
  const month = date.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(
    year,
    month,
    Math.min(date.getUTCDate(), lastDay),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    date.getUTCMilliseconds(),
  ));
}

/** Prime runs the same vision flow on its own partner links; the client says
 *  which club it is acting for and the membership gate proves it. */
type VisionClub = "pulse" | "prime";

function visionClubOf(request: NextRequest): VisionClub {
  return request.nextUrl.searchParams.get("club") === "prime" ? "prime" : "pulse";
}

/** Links written before clubs existed are Pulse rows. */
function clubFilter(club: VisionClub) {
  return club === "pulse" ? { $in: ["pulse", null] } : club;
}

function memberLabel(club: VisionClub) {
  return club === "prime" ? "Prime" : "Pulse";
}

function memberName(user: any, club: VisionClub): string {
  return user?.name ?? `${memberLabel(club)} member`;
}

function createInviteCode() {
  return Array.from(
    { length: 6 },
    () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
  ).join("");
}

async function ensureIndexes(db: Awaited<ReturnType<typeof getDb>>) {
  if (!indexesReady) {
    indexesReady = Promise.all([
      db.collection(PLAN_COLLECTION).createIndex({ userId: 1 }, { unique: true }),
      db.collection(LINK_COLLECTION).createIndex({ code: 1 }, { unique: true }),
      db.collection(LINK_COLLECTION).createIndex(
        { ownerId: 1, partnerId: 1 },
        {
          unique: true,
          partialFilterExpression: { status: "accepted" },
        },
      ),
      db.collection(LINK_COLLECTION).createIndex({ ownerId: 1, status: 1 }),
      db.collection(LINK_COLLECTION).createIndex({ partnerId: 1, status: 1 }),
    ]).then(() => undefined);
  }
  await indexesReady;
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errorJson(error: string, status: number, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

async function requirePulseMember(request: NextRequest) {
  const club = visionClubOf(request);
  const session = await resolveSession(request);
  if (!session) return { response: errorJson("Sign in to use this skill.", 401) };

  const db = await getDb();
  const user = await resolveUserDoc(db, session.id);
  if (!user) return { response: errorJson("Your account could not be found.", 401) };

  const membership = await getLatestMembership(user._id.toString());
  if (membership?.status !== "active" || membership.clubSlug !== club) {
    return {
      response: errorJson(
        `You and your accountability partners must be active ${memberLabel(club)} Club members.`,
        403,
      ),
    };
  }

  await ensureIndexes(db);
  return { db, user, club };
}

function serializePlan(doc: any) {
  if (!doc) return null;
  const progress = Array.isArray(doc.progress)
    ? doc.progress.map((entry: any) => ({
        id: String(entry.id ?? ""),
        amount: Math.max(0, Number(entry.amount) || 0),
        createdAt: entry.createdAt ?? null,
      }))
    : [];
  const goal = doc.goal && typeof doc.goal === "object"
    ? {
        title: String(doc.goal.title ?? ""),
        targetAmount: Math.max(0, Number(doc.goal.targetAmount) || 0),
        linkedGuidingWord: String(doc.goal.linkedGuidingWord ?? ""),
        startedAt: doc.goal.startedAt ?? null,
        targetDate: doc.goal.targetDate ?? null,
      }
    : null;
  const amountSaved = progress.reduce(
    (total: number, entry: { amount: number }) => total + entry.amount,
    0,
  );
  return {
    id: String(doc._id),
    vision: typeof doc.vision === "string" ? doc.vision : "",
    guidingWords: Array.isArray(doc.guidingWords)
      ? doc.guidingWords.filter((word: unknown): word is string => typeof word === "string")
      : [],
    goal,
    amountSaved,
    progress,
    completedLessons: Array.isArray(doc.completedLessons)
      ? doc.completedLessons.filter((lesson: unknown) => lesson === "vision" || lesson === "goal")
      : [],
    updatedAt: doc.updatedAt ?? null,
  };
}

export async function GET(request: NextRequest) {
  try {
    const access = await requirePulseMember(request);
    if ("response" in access) return access.response;

    const { db, user, club } = access;
    const userId = user._id.toString();
    const [plan, links, invitations, incoming] = await Promise.all([
      db.collection(PLAN_COLLECTION).findOne({ userId }),
      db.collection(LINK_COLLECTION).find({ ownerId: userId, status: "accepted", club: clubFilter(club) }).toArray(),
      db.collection(LINK_COLLECTION).find({
        ownerId: userId,
        status: "pending",
        club: clubFilter(club),
        expiresAt: { $gt: now() },
      }).sort({ createdAt: 1 }).toArray(),
      db.collection(LINK_COLLECTION).find({ partnerId: userId, status: "accepted", club: clubFilter(club) }).toArray(),
    ]);

    const partners = await Promise.all(
      links.map(async (link: any) => {
        const partner = await resolveUserDoc(db, link.partnerId);
        return {
          linkId: String(link._id),
          userId: link.partnerId,
          name: memberName(partner, club),
          acceptedAt: link.acceptedAt,
        };
      }),
    );

    const accountabilityFor = await Promise.all(
      incoming.map(async (link: any) => {
        const [owner, ownerPlan] = await Promise.all([
          resolveUserDoc(db, link.ownerId),
          db.collection(PLAN_COLLECTION).findOne({ userId: link.ownerId }),
        ]);
        return {
          linkId: String(link._id),
          ownerName: memberName(owner, club),
          plan: serializePlan(ownerPlan),
        };
      }),
    );

    return json({
      plan: serializePlan(plan),
      partners,
      partnerCount: partners.length,
      pendingInvitations: invitations.map((invite: any) => ({
        invitationId: String(invite._id),
        code: invite.code,
        expiresAt: invite.expiresAt,
      })),
      accountabilityFor,
    });
  } catch (error) {
    console.error("GET /api/pulse/vision-goal error:", error);
    return errorJson("Internal server error", 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const access = await requirePulseMember(request);
    if ("response" in access) return access.response;

    const { db, user, club } = access;
    const userId = user._id.toString();
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      statement?: string;
      guidingWords?: string[];
      goalTitle?: string;
      targetAmount?: number;
      linkedGuidingWord?: string;
      amount?: number;
      lessonId?: string;
      code?: string;
      invitationId?: string;
      linkId?: string;
    };
    const action = String(body.action ?? "");
    const plans = db.collection(PLAN_COLLECTION);
    const links = db.collection(LINK_COLLECTION);
    const timestamp = now();

    if (action === "saveVision") {
      const vision = typeof body.statement === "string" ? body.statement.trim() : "";
      const words = Array.isArray(body.guidingWords)
        ? body.guidingWords.map((word) => String(word).trim()).filter(Boolean)
        : [];
      if (!vision || vision.length > 300) {
        return errorJson("Write a vision of up to 300 characters.", 400);
      }
      if (words.length < 3 || words.length > 4 || new Set(words).size !== words.length) {
        return errorJson("Choose 3 or 4 different guiding words.", 400);
      }
      const existingPlan = await plans.findOne({ userId }, { projection: { goal: 1 } });
      await plans.updateOne(
        { userId },
        {
          $set: { vision, guidingWords: words, updatedAt: timestamp },
          $setOnInsert: { createdAt: timestamp, goal: null, progress: [], completedLessons: [] },
        },
        { upsert: true },
      );
      if (
        existingPlan?.goal &&
        !words.includes(String(existingPlan.goal.linkedGuidingWord ?? ""))
      ) {
        await plans.updateOne(
          { userId },
          {
            $set: { "goal.linkedGuidingWord": "", updatedAt: timestamp },
            $pull: { completedLessons: "goal" },
          },
        );
      }
      return json({ saved: true });
    }

    if (action === "saveGoal") {
      const goalTitle = typeof body.goalTitle === "string" ? body.goalTitle.trim() : "";
      const targetAmount = Number(body.targetAmount);
      const linkedGuidingWord = typeof body.linkedGuidingWord === "string"
        ? body.linkedGuidingWord.trim()
        : "";
      if (!goalTitle || goalTitle.length > 120) {
        return errorJson("Enter a goal of up to 120 characters.", 400);
      }
      if (!Number.isSafeInteger(targetAmount) || targetAmount < 1) {
        return errorJson("Enter a target amount greater than zero.", 400);
      }
      if (!linkedGuidingWord) {
        return errorJson("Link your goal to one of your guiding words.", 400);
      }
      const existing = await plans.findOne({ userId });
      if (!existing?.vision || !Array.isArray(existing.guidingWords) || existing.guidingWords.length < 3) {
        return errorJson("Save your vision and at least three guiding words first.", 409);
      }
      if (
        linkedGuidingWord &&
        !((Array.isArray(existing?.guidingWords) ? existing.guidingWords : []).includes(linkedGuidingWord))
      ) {
        return errorJson("Choose one of your saved guiding words.", 400);
      }
      const startedAt = existing?.goal?.startedAt
        ? new Date(existing.goal.startedAt)
        : timestamp;
      await plans.updateOne(
        { userId },
        {
          $set: {
            goal: {
              title: goalTitle,
              targetAmount,
              linkedGuidingWord,
              startedAt,
              targetDate: addThreeYears(startedAt),
            },
            updatedAt: timestamp,
          },
          $setOnInsert: { createdAt: timestamp, vision: "", guidingWords: [], progress: [], completedLessons: [] },
        },
        { upsert: true },
      );
      return json({ saved: true, targetDate: addThreeYears(startedAt) });
    }

    if (action === "recordProgress") {
      const amount = Number(body.amount);
      if (!Number.isSafeInteger(amount) || amount < 1) {
        return errorJson("Enter a progress amount greater than zero.", 400);
      }
      const existing = await plans.findOne({ userId }, { projection: { _id: 1 } });
      if (!existing) return errorJson("Save your three-year goal before recording progress.", 409);
      const entry = { id: new ObjectId().toString(), amount, createdAt: timestamp };
      await plans.updateOne({ userId }, { $push: { progress: entry }, $set: { updatedAt: timestamp } });
      return json({ entry });
    }

    if (action === "completeLesson") {
      if (body.lessonId !== "vision" && body.lessonId !== "goal") {
        return errorJson("Choose a valid lesson.", 400);
      }
      const currentPlan = await plans.findOne({ userId });
      if (body.lessonId === "vision" && (!currentPlan?.vision || currentPlan.guidingWords?.length < 3)) {
        return errorJson("Save your vision and guiding words before completing the lesson.", 409);
      }
      if (body.lessonId === "goal") {
        const partnerCount = await links.countDocuments({
          ownerId: userId,
          status: "accepted",
          club: clubFilter(club),
        });
        if (!currentPlan?.goal || partnerCount < 2) {
          return errorJson("Save your three-year goal and link at least two Pulse accountability partners first.", 409);
        }
      }
      await plans.updateOne(
        { userId },
        {
          $addToSet: { completedLessons: body.lessonId },
          $set: { updatedAt: timestamp },
          $setOnInsert: { createdAt: timestamp, vision: "", guidingWords: [], goal: null, progress: [] },
        },
        { upsert: true },
      );
      return json({ saved: true });
    }

    if (action === "createInvite") {
      const limit = rateLimit(`pulse-vision-create:${userId}:${clientIp(request)}`, 10, 60_000);
      if (!limit.ok) {
        return errorJson("Too many invitations. Please wait before creating another code.", 429, rateLimitHeaders(limit));
      }
      const expiresAt = new Date(timestamp.getTime() + INVITE_DAYS * 24 * 60 * 60 * 1000);
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const invitation = {
          _id: new ObjectId(),
          ownerId: userId,
          code: createInviteCode(),
          club,
          status: "pending",
          createdAt: timestamp,
          expiresAt,
        };
        try {
          await links.insertOne(invitation);
          return json({
            invitationId: invitation._id.toString(),
            code: invitation.code,
            expiresAt: invitation.expiresAt,
          }, 201);
        } catch (error) {
          if (error instanceof MongoServerError && error.code === 11000) continue;
          throw error;
        }
      }
      return errorJson("Could not create an invitation code. Please try again.", 503);
    }

    if (action === "acceptInvite") {
      const limit = rateLimit(`pulse-vision-accept:${userId}:${clientIp(request)}`, 6, 60_000);
      if (!limit.ok) {
        return errorJson("Too many code attempts. Please wait before trying again.", 429, rateLimitHeaders(limit));
      }
      const code = normalizeInviteCode(body.code);
      if (code.length !== 6) return errorJson("Enter the six-character invitation code.", 400);
      const invitation = await links.findOne({
        code,
        status: "pending",
        club: clubFilter(club),
        expiresAt: { $gt: timestamp },
      });
      if (!invitation) return errorJson("This code is invalid, expired, or already used.", 404);
      if (invitation.ownerId === userId) return errorJson("You cannot accept your own invitation.", 400);
      const inviterMembership = await getLatestMembership(invitation.ownerId);
      if (inviterMembership?.status !== "active" || inviterMembership.clubSlug !== club) {
        return errorJson(
          `The inviter must be an active ${memberLabel(club)} Club member.`,
          403,
        );
      }
      const existingLink = await links.findOne({
        ownerId: invitation.ownerId,
        partnerId: userId,
        status: "accepted",
        club: clubFilter(club),
      });
      if (existingLink) return errorJson("You are already this member's accountability partner.", 409);
      let result;
      try {
        result = await links.updateOne(
          {
            _id: invitation._id,
            status: "pending",
            expiresAt: { $gt: timestamp },
          },
          {
            $set: {
              status: "accepted",
              partnerId: userId,
              acceptedAt: timestamp,
              updatedAt: timestamp,
            },
          },
        );
      } catch (error) {
        if (error instanceof MongoServerError && error.code === 11000) {
          return errorJson("You are already this member's accountability partner.", 409);
        }
        throw error;
      }
      if (result.modifiedCount !== 1) {
        return errorJson("This invitation has already been used or expired.", 409);
      }
      return json({
        accepted: true,
        ownerName: memberName(await resolveUserDoc(db, invitation.ownerId), club),
      });
    }

    if (action === "cancelInvite") {
      const invitationId = String(body.invitationId ?? "");
      if (!ObjectId.isValid(invitationId)) return errorJson("Invitation id is invalid.", 400);
      const result = await links.updateOne(
        {
          _id: new ObjectId(invitationId),
          ownerId: userId,
          status: "pending",
          club: clubFilter(club),
        },
        { $set: { status: "cancelled", updatedAt: timestamp } },
      );
      if (result.matchedCount !== 1) return errorJson("Invitation not found or no longer pending.", 404);
      return json({ cancelled: true });
    }

    if (action === "removePartner") {
      const linkId = String(body.linkId ?? "");
      if (!ObjectId.isValid(linkId)) return errorJson("Partner link is invalid.", 400);
      const link = await links.findOne({
        _id: new ObjectId(linkId),
        status: "accepted",
        club: clubFilter(club),
        $or: [{ ownerId: userId }, { partnerId: userId }],
      }, { projection: { ownerId: 1, club: 1 } });
      if (!link) return errorJson("Partner link not found.", 404);
      const result = await links.updateOne(
        {
          _id: new ObjectId(linkId),
          status: "accepted",
          club: clubFilter(club),
          $or: [{ ownerId: userId }, { partnerId: userId }],
        },
        { $set: { status: "revoked", revokedAt: timestamp, updatedAt: timestamp } },
      );
      if (result.matchedCount !== 1) return errorJson("Partner link not found.", 404);
      const remainingPartners = await links.countDocuments({
        ownerId: link.ownerId,
        status: "accepted",
        club: clubFilter(club),
      });
      if (remainingPartners < 2) {
        await plans.updateOne(
          { userId: link.ownerId },
          { $pull: { completedLessons: "goal" }, $set: { updatedAt: timestamp } },
        );
      }
      return json({ removed: true });
    }

    return errorJson("Unknown action.", 400);
  } catch (error) {
    console.error("POST /api/pulse/vision-goal error:", error);
    return errorJson("Internal server error", 500);
  }
}
