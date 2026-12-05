import { NextRequest } from "next/server";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import {
  COUPLES_COLLECTION,
  COUPLE_INVITATIONS_COLLECTION,
  COUPLE_STATUS,
  INVITATION_STATUS,
  PRIVATE_ANSWERS_COLLECTION,
  canonicalInviteCode,
  coupleId,
  isObjectId,
  normalizeInviteCode,
  now,
  resolveUserDoc,
  seasonStartOf,
  shortCode,
  userDisplayName,
} from "@/lib/couple";
import { notifyUser } from "@/lib/spark-notify";
import { getLatestMembership } from "@/lib/club-join";

/** POST /api/couple        invite | cancel | accept | unlink
 *  GET  /api/couple        couple status for the signed-in user
 *
 * Body (action in JSON):
 *  { action: "invite" }
 *  { action: "cancel", invitationId }
 *  { action: "accept", code }     (code or invitationId)
 *  { action: "unlink" }
 */

async function requireUser(request: NextRequest) {
  const session = await resolveSession(request);
  if (!session) return null;
  const db = await getDb();
  const user = await resolveUserDoc(db, session.id);
  return { user, session };
}

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireUser(request);
    if (!resolved) {
      return new Response(JSON.stringify({ error: "Sign in" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    const { user } = resolved;
    const db = await getDb();

    const couple = await db.collection(COUPLES_COLLECTION).findOne({
      $or: [{ spouseA: user._id.toString() }, { spouseB: user._id.toString() }],
    });
    if (!couple) {
      const invitation = await db.collection(COUPLE_INVITATIONS_COLLECTION).findOne(
        {
          inviterId: user._id.toString(),
          status: INVITATION_STATUS.PENDING,
          expiresAt: { $gt: now() },
        },
        { sort: { createdAt: -1 } },
      );
      return new Response(
        JSON.stringify({
          data: {
            couple: null,
            status: null,
            pendingInvitation: invitation
              ? {
                  invitationId: invitation._id.toString(),
                  code: invitation.code,
                  expiresAt: invitation.expiresAt,
                }
              : null,
          },
        }),
        { headers: { "Content-Type": "application/json" } },
      );
    }

    const me = user._id.toString();
    const spouseId = couple.spouseA === me ? couple.spouseB : couple.spouseA;
    const spouse = await db.collection("user").findOne({ _id: toObjectIdSafe(spouseId) });

    return new Response(
      JSON.stringify({
        data: {
          couple: {
            id: couple._id.toString(),
            status: couple.status,
            planYearStart: couple.planYearStart,
            planYear: couple.planYear,
            spouseId,
            spouseName: spouse ? userDisplayName(spouse) : "Spouse",
            spouseImage: spouse?.image || null,
            linkedAt: couple.createdAt,
            archivedAt: couple.archivedAt,
          },
          status: couple.status,
          pendingInvitation: null,
        },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("GET /api/couple error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

function toObjectIdSafe(value: string) {
  try {
    return new ObjectId(value);
  } catch {
    return value;
  }
}

export async function POST(request: NextRequest) {
  try {
    const resolved = await requireUser(request);
    if (!resolved) {
      return new Response(JSON.stringify({ error: "Sign in" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    const { user } = resolved;
    const db = await getDb();

    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      invitationId?: string;
      code?: string;
    };
    const action = String(body.action || "").trim();

    if (action !== "unlink" && action !== "accept") {
      const existing = await db.collection(COUPLES_COLLECTION).findOne({
        $or: [{ spouseA: user._id.toString() }, { spouseB: user._id.toString() }],
        status: { $in: [COUPLE_STATUS.PENDING, COUPLE_STATUS.LINKED] },
      });
      if (existing) {
        return new Response(
          JSON.stringify({ error: "You are already in a couple" }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        );
      }
    }

    if (action === "invite") {
      return handleInvite(db, user);
    }
    if (action === "cancel") {
      return handleCancel(db, user, body.invitationId);
    }
    if (action === "accept") {
      return handleAccept(db, user, body.code, body.invitationId);
    }
    if (action === "unlink") {
      return handleUnlink(db, user);
    }

    return new Response(JSON.stringify({ error: "Unknown action" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("POST /api/couple error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

async function isActiveSparkMember(userId: string): Promise<boolean> {
  const membership = await getLatestMembership(userId);
  return membership?.status === "active" && membership?.clubSlug === "spark";
}

async function handleInvite(db: any, inviter: any) {
  const inviterId = inviter._id.toString();

  if (!(await isActiveSparkMember(inviterId))) {
    return new Response(
      JSON.stringify({ error: "You must be a Spark Club member to invite a spouse" }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    );
  }

  // Reuse the live invitation so the code on screen is always the one in the
  // database. Minting a second code left spouses sharing a stale one.
  const existing = await db.collection(COUPLE_INVITATIONS_COLLECTION).findOne(
    {
      inviterId,
      status: INVITATION_STATUS.PENDING,
      expiresAt: { $gt: now() },
    },
    { sort: { createdAt: -1 } },
  );
  if (existing) {
    return new Response(
      JSON.stringify({
        data: {
          invitationId: existing._id.toString(),
          code: existing.code,
          expiresAt: existing.expiresAt,
          message: "Invitation already pending. Share the code or link with your spouse.",
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }

  const code = shortCode();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

  const doc = {
    _id: coupleId(),
    inviterId,
    code,
    status: INVITATION_STATUS.PENDING,
    createdAt: now(),
    expiresAt,
  };
  await db.collection(COUPLE_INVITATIONS_COLLECTION).insertOne(doc);

  return new Response(
    JSON.stringify({
      data: {
        invitationId: doc._id,
        code,
        expiresAt,
        message: "Invitation created. Share the code or link with your spouse.",
      },
    }),
    { status: 201, headers: { "Content-Type": "application/json" } },
  );
}

async function handleCancel(db: any, user: any, invitationId: string | undefined) {
  if (!invitationId || !isObjectId(invitationId)) {
    return new Response(JSON.stringify({ error: "Invitation id is required" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Invitation _ids are stored as hex strings; also tolerate ObjectId docs.
  const match = { inviterId: user._id.toString(), status: INVITATION_STATUS.PENDING };
  const update = { $set: { status: INVITATION_STATUS.CANCELLED, updatedAt: now() } };
  let result = await db
    .collection(COUPLE_INVITATIONS_COLLECTION)
    .updateOne({ ...match, _id: invitationId }, update);
  if (result.matchedCount === 0 && isObjectId(invitationId)) {
    result = await db
      .collection(COUPLE_INVITATIONS_COLLECTION)
      .updateOne({ ...match, _id: new ObjectId(invitationId) }, update);
  }
  if (result.matchedCount === 0) {
    return new Response(JSON.stringify({ error: "Invitation not found or not yours" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  return new Response(JSON.stringify({ data: { cancelled: true } }), {
    headers: { "Content-Type": "application/json" },
  });
}

async function handleAccept(db: any, user: any, code: string | undefined, invitationId: string | undefined) {
  const userId = user._id.toString();

  let invitation: any = null;
  const invitations = db.collection(COUPLE_INVITATIONS_COLLECTION);
  if (invitationId && isObjectId(invitationId)) {
    // Invitation _ids are stored as hex strings; also tolerate ObjectId docs.
    invitation = await invitations.findOne({ _id: invitationId });
    if (!invitation) {
      invitation = await invitations.findOne({ _id: new ObjectId(invitationId) });
    }
  }
  const normalizedCode = normalizeInviteCode(code);
  if (!invitation && normalizedCode) {
    invitation = await invitations.findOne({ code: normalizedCode });
    // Codes minted before the unambiguous alphabet could contain O/I/L (typed as
    // 0/1) or 0/1 (typed as O/I). New codes contain none of these glyphs, so
    // this comparison only ever rescues pre-existing codes.
    if (!invitation && /[O0IL1]/.test(normalizedCode)) {
      const canonical = canonicalInviteCode(normalizedCode);
      const pending = await invitations
        .find({ status: INVITATION_STATUS.PENDING })
        .toArray();
      invitation =
        pending.find((doc: any) => canonicalInviteCode(doc.code) === canonical) ?? null;
    }
  }
  if (!invitation) {
    return new Response(
      JSON.stringify({
        error: "Invitation not found. Check the code with your spouse — codes expire after 7 days.",
      }),
      { status: 404, headers: { "Content-Type": "application/json" } },
    );
  }

  if (invitation.status !== INVITATION_STATUS.PENDING) {
    return new Response(JSON.stringify({ error: "Invitation is no longer pending" }), {
      status: 409,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (invitation.expiresAt && new Date(invitation.expiresAt) < now()) {
    await db.collection(COUPLE_INVITATIONS_COLLECTION).updateOne(
      { _id: invitation._id },
      { $set: { status: INVITATION_STATUS.EXPIRED, updatedAt: now() } },
    );
    return new Response(JSON.stringify({ error: "Invitation has expired" }), {
      status: 410,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (invitation.inviterId === userId) {
    return new Response(JSON.stringify({ error: "You cannot accept your own invitation" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!(await isActiveSparkMember(userId))) {
    return new Response(JSON.stringify({ error: "You must be a Spark Club member to accept" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  for (const id of [invitation.inviterId, userId]) {
    const existing = await db.collection(COUPLES_COLLECTION).findOne({
      $or: [{ spouseA: id }, { spouseB: id }],
      status: { $in: [COUPLE_STATUS.PENDING, COUPLE_STATUS.LINKED] },
    });
    if (existing) {
      return new Response(JSON.stringify({ error: "One of you is already in a couple" }), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      });
    }
  }

  const coupleIdVal = coupleId();
  const planStart = seasonStartOf(now());

  const coupleDoc = {
    _id: coupleIdVal,
    spouseA: invitation.inviterId,
    spouseB: userId,
    status: COUPLE_STATUS.LINKED,
    planYearStart: planStart,
    planYear: 1,
    createdAt: now(),
    updatedAt: now(),
  };
  await db.collection(COUPLES_COLLECTION).insertOne(coupleDoc);

  await db.collection(COUPLE_INVITATIONS_COLLECTION).updateOne(
    { _id: invitation._id },
    { $set: { status: INVITATION_STATUS.ACCEPTED, updatedAt: now() } },
  );

  const inviter = await resolveUserDoc(db, invitation.inviterId);
  await notifyUser(db, invitation.inviterId, {
    type: "couple_linked",
    title: "You are now linked",
    body: `${userDisplayName(user)} accepted your invitation. You are linked as a couple.`,
    data: { section: "spark", route: "/spark/couple", coupleId: coupleIdVal },
  }).catch(() => undefined);
  return new Response(
    JSON.stringify({
      data: {
        coupleId: coupleIdVal,
        status: COUPLE_STATUS.LINKED,
        spouse: {
          id: inviter ? inviter._id.toString() : invitation.inviterId,
          name: userDisplayName(inviter),
        },
        message: "You are now linked as a couple.",
      },
    }),
    { status: 201, headers: { "Content-Type": "application/json" } },
  );
}

async function handleUnlink(db: any, user: any) {
  const userId = user._id.toString();

  const couple = await db.collection(COUPLES_COLLECTION).findOne({
    $or: [{ spouseA: userId }, { spouseB: userId }],
    status: { $in: [COUPLE_STATUS.LINKED, COUPLE_STATUS.PENDING] },
  });
  if (!couple) {
    return new Response(JSON.stringify({ error: "No active couple to unlink" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }

  const departing = userId;
  const remaining = couple.spouseA === departing ? couple.spouseB : couple.spouseA;

  await db.collection(COUPLES_COLLECTION).updateOne(
    { _id: couple._id },
    {
      $set: {
        status: COUPLE_STATUS.ARCHIVED,
        archivedAt: now(),
        archivedBy: departing,
        updatedAt: now(),
      },
    },
  );

  await db.collection(PRIVATE_ANSWERS_COLLECTION).updateMany(
    { coupleId: couple._id.toString(), spouseId: departing },
    { $set: { accessibleByOwner: false, updatedAt: now() } },
  );

  return new Response(
    JSON.stringify({
      data: {
        unlinked: true,
        coupleId: couple._id.toString(),
        message:
          "Couple archived. Your own answers remain visible to you read-only; your spouse's access is removed.",
      },
    }),
    { headers: { "Content-Type": "application/json" } },
  );
}