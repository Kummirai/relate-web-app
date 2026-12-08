/**
 * Pulse Club accountability pairing — shared by every Pulse skill.
 *
 * A Pulse member has one accountability partner for the club, not one per
 * skill, so the pair lives here instead of inside each skill module. Lesson
 * state is keyed by the pair document's id, so an adopted pair keeps its
 * original id and existing progress stays valid.
 *
 * Pairs created before this module lived in `pulse_stress_pairs`. Those rows
 * are read as a fallback and adopted on first touch; codes still pending there
 * stay redeemable, so nothing has to migrate in one go.
 */

import { MongoServerError, ObjectId } from "mongodb";
import { randomInt } from "node:crypto";
import type { Db } from "mongodb";
import type { NextRequest } from "next/server";
import { now, resolveUserDoc, userDisplayName } from "./couple";
import { resolveSession } from "./community-auth";
import { getDb } from "./mongodb";
import { getLatestMembership } from "./club-join";
import { errorJson } from "./spark-routine";

export const PULSE_PAIRS = "pulse_pairs";
export const PULSE_INVITES = "pulse_invites";
const LEGACY_PAIRS = "pulse_stress_pairs";
const LEGACY_INVITES = "pulse_stress_invites";

const INVITE_DAYS = 7;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export type PulsePairRow = {
  _id: ObjectId;
  memberA: string;
  memberB: string;
  status: string;
  createdAt?: Date;
};

export type PulseMember = { db: Db; user: any };

let indexesReady: Promise<void> | null = null;

export async function ensurePulsePairIndexes(db: Db): Promise<void> {
  if (!indexesReady) {
    const attempt = Promise.all([
      db.collection(PULSE_PAIRS).createIndex({ memberA: 1, status: 1 }),
      db.collection(PULSE_PAIRS).createIndex({ memberB: 1, status: 1 }),
      db.collection(PULSE_INVITES).createIndex({ code: 1 }, { unique: true }),
      db.collection(PULSE_INVITES).createIndex({ ownerId: 1, status: 1 }),
      db.collection(PULSE_INVITES).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ])
      .then(() => undefined)
      .catch(() => {
        // Index creation is best-effort; retry on the next request.
        indexesReady = null;
      });
    indexesReady = attempt;
  }
  await indexesReady;
}

/** Session, account and active Pulse membership — the gate for every Pulse skill. */
export async function requirePulseMember(
  request: NextRequest,
): Promise<PulseMember | { response: Response }> {
  const session = await resolveSession(request);
  if (!session) return { response: errorJson("Sign in to use this skill.", 401) };
  const db = await getDb();
  const user = await resolveUserDoc(db, session.id);
  if (!user) return { response: errorJson("Your account could not be found.", 401) };
  const membership = await getLatestMembership(user._id.toString());
  if (membership?.status !== "active" || membership.clubSlug !== "pulse") {
    return { response: errorJson("This skill is for active Pulse Club members.", 403) };
  }
  await ensurePulsePairIndexes(db);
  return { db, user };
}

function isActiveFilter(userId: string) {
  return { status: "active", $or: [{ memberA: userId }, { memberB: userId }] };
}

/**
 * The member's accountability partner, whichever collection holds it.
 * A legacy row is copied into the shared collection with its id unchanged so
 * every skill resolves the same pair key and no lesson state is orphaned.
 */
export async function getPulsePairRow(db: Db, userId: string): Promise<PulsePairRow | null> {
  const shared = (await db
    .collection(PULSE_PAIRS)
    .findOne(isActiveFilter(userId))) as PulsePairRow | null;
  if (shared) return shared;

  const legacy = (await db
    .collection(LEGACY_PAIRS)
    .findOne(isActiveFilter(userId))) as PulsePairRow | null;
  if (!legacy) return null;

  try {
    await db.collection(PULSE_PAIRS).insertOne({
      ...legacy,
      adoptedFrom: LEGACY_PAIRS,
      adoptedAt: now(),
    } as any);
  } catch (error) {
    // Duplicate key means another request adopted it first — either way the id matches.
    if (!(error instanceof MongoServerError && error.code === 11000)) {
      console.error("Pulse pair adoption failed:", error);
    }
  }
  return legacy;
}

async function activePairCount(db: Db, userId: string): Promise<number> {
  const [shared, legacy] = await Promise.all([
    db.collection(PULSE_PAIRS).countDocuments(isActiveFilter(userId)),
    db.collection(LEGACY_PAIRS).countDocuments(isActiveFilter(userId)),
  ]);
  return shared || legacy;
}

function createInviteCode() {
  return Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}

export type PulsePairState = {
  linked: boolean;
  pairId: string | null;
  iAmA: boolean;
  partnerName: string | null;
  pendingInvitations: { invitationId: string; code: string; expiresAt: Date }[];
};

export async function getPulsePairState(db: Db, user: any): Promise<PulsePairState> {
  const me = user._id.toString();
  const pair = await getPulsePairRow(db, me);
  let partnerName: string | null = null;
  if (pair) {
    const partnerId = pair.memberA === me ? pair.memberB : pair.memberA;
    const partner = await resolveUserDoc(db, partnerId);
    partnerName = partner ? userDisplayName(partner) : "Your partner";
  }
  const live = { ownerId: me, status: "pending" as const, expiresAt: { $gt: now() } };
  const [shared, legacy] = await Promise.all([
    db.collection(PULSE_INVITES).find(live).toArray(),
    db.collection(LEGACY_INVITES).find(live).toArray(),
  ]);
  return {
    linked: Boolean(pair),
    pairId: pair ? pair._id.toString() : null,
    iAmA: pair ? pair.memberA === me : true,
    partnerName,
    pendingInvitations: [...shared, ...legacy].map((invite: any) => ({
      invitationId: invite._id.toString(),
      code: invite.code,
      expiresAt: invite.expiresAt,
    })),
  };
}

/** Resolver used by the shared lesson engine. Mirrors requireSparkCouple. */
export async function resolvePulsePair(request: NextRequest) {
  const base = await requirePulseMember(request);
  if ("response" in base) return null;
  const { db, user } = base;
  const me = user._id.toString();
  const pair = await getPulsePairRow(db, me);
  if (!pair) return null;
  const iAmA = pair.memberA === me;
  return {
    db,
    user,
    couple: pair,
    me,
    iAmA,
    spouseId: (iAmA ? pair.memberB : pair.memberA) as string,
    coupleId: pair._id.toString(),
  };
}

export async function createPulseInvite(db: Db, userId: string): Promise<string> {
  if (await getPulsePairRow(db, userId)) {
    throw new Error("You already have an accountability partner.");
  }
  const invites = db.collection(PULSE_INVITES);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = createInviteCode();
    const created = now();
    try {
      await invites.insertOne({
        code,
        ownerId: userId,
        status: "pending",
        createdAt: created,
        expiresAt: new Date(created.getTime() + INVITE_DAYS * 24 * 60 * 60 * 1000),
      });
      return code;
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) continue;
      throw error;
    }
  }
  throw new Error("Could not create a code. Please try again.");
}

/** Put a claimed code back so the member can try again after a failed link. */
async function releaseInvite(db: Db, collection: string, invitationId: any, userId: string) {
  const invites = db.collection(collection);
  const invite = (await invites.findOne({
    _id: invitationId,
    status: "accepted",
    acceptedBy: userId,
  })) as any;
  if (!invite) return;
  const expired = new Date(invite.expiresAt).getTime() <= now().getTime();
  await invites.updateOne(
    { _id: invitationId, status: "accepted", acceptedBy: userId },
    {
      $set: { status: expired ? "expired" : "pending" },
      $unset: { acceptedBy: "", acceptedAt: "" },
    },
  );
}

export async function acceptPulseInvite(
  db: Db,
  user: any,
  rawCode: string,
): Promise<{ ownerName: string }> {
  const code = String(rawCode || "").replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 6);
  if (code.length !== 6) throw new Error("Enter the six-character code from a Pulse member.");
  const me = user._id.toString();

  // Codes issued before pairing was shared still live in the legacy collection.
  const [sharedPending, legacyPending] = await Promise.all([
    db.collection(PULSE_INVITES).findOne({ code, status: "pending" }) as Promise<any>,
    db.collection(LEGACY_INVITES).findOne({ code, status: "pending" }) as Promise<any>,
  ]);
  const collection = sharedPending ? PULSE_INVITES : legacyPending ? LEGACY_INVITES : null;
  const pending = sharedPending || legacyPending;
  if (!collection || !pending) throw new Error("That code was not found or has already been used.");
  if (pending.ownerId === me) throw new Error("You cannot accept your own invitation.");
  if (new Date(pending.expiresAt).getTime() <= now().getTime()) {
    await db.collection(collection).updateOne({ _id: pending._id }, { $set: { status: "expired" } });
    throw new Error("That code has expired. Ask your partner for a new one.");
  }

  // Claim the code atomically so two people cannot use it at once.
  const claimAt = now();
  const invites = db.collection(collection);
  const invite = (await invites.findOneAndUpdate(
    { _id: pending._id, status: "pending", expiresAt: { $gt: claimAt } },
    { $set: { status: "accepted", acceptedBy: me, acceptedAt: claimAt } },
    { returnDocument: "after" },
  )) as any;
  if (!invite) throw new Error("That code has expired or has already been used.");

  const pairs = db.collection(PULSE_PAIRS);
  let pairCreated = false;
  try {
    const ownerId = String(invite.ownerId);
    const ownerMembership = await getLatestMembership(ownerId);
    if (ownerMembership?.status !== "active" || ownerMembership.clubSlug !== "pulse") {
      throw new Error("The inviter must be an active Pulse Club member.");
    }
    if (await getPulsePairRow(db, me)) {
      throw new Error("You already have an accountability partner.");
    }
    if (await getPulsePairRow(db, ownerId)) {
      throw new Error("That member already has an accountability partner.");
    }

    const owner = await resolveUserDoc(db, ownerId);
    const ownerName = owner ? userDisplayName(owner) : "your partner";
    const pairId = new ObjectId();
    await pairs.insertOne({
      _id: pairId,
      memberA: ownerId,
      memberB: me,
      status: "active",
      createdAt: now(),
    });
    pairCreated = true;

    // Guard against two invites from the same member being accepted at once.
    const [ownerPairs, myPairs] = await Promise.all([
      activePairCount(db, ownerId),
      activePairCount(db, me),
    ]);
    if (ownerPairs > 1 || myPairs > 1) {
      await pairs.deleteOne({ _id: pairId });
      pairCreated = false;
      throw new Error("That member just linked with someone else. Please try again.");
    }

    // Any other codes either member shared are now moot.
    for (const target of [PULSE_INVITES, LEGACY_INVITES]) {
      void db
        .collection(target)
        .updateMany(
          { _id: { $ne: invite._id }, status: "pending", ownerId: { $in: [ownerId, me] } },
          { $set: { status: "cancelled" } },
        )
        .catch(() => undefined);
    }

    return { ownerName };
  } catch (error) {
    if (!pairCreated) await releaseInvite(db, collection, invite._id, me);
    throw error;
  }
}

export async function cancelPulseInvite(db: Db, userId: string, invitationId: string): Promise<void> {
  if (!ObjectId.isValid(invitationId)) throw new Error("Invitation id is invalid.");
  const id = new ObjectId(invitationId);
  for (const collection of [PULSE_INVITES, LEGACY_INVITES]) {
    const result = await db.collection(collection).updateOne(
      { _id: id, ownerId: userId, status: "pending" },
      { $set: { status: "cancelled" } },
    );
    if (result.matchedCount === 1) return;
  }
  throw new Error("Invitation not found or no longer pending.");
}

export async function removePulsePartner(db: Db, userId: string): Promise<void> {
  const pair = await getPulsePairRow(db, userId);
  if (!pair) throw new Error("No accountability partner link found.");
  const ended = { $set: { status: "ended", endedAt: now(), endedBy: userId } };
  await db.collection(PULSE_PAIRS).updateOne({ _id: pair._id }, ended);
  await db.collection(LEGACY_PAIRS).updateOne({ _id: pair._id }, ended);
}
