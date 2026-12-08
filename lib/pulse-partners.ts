/**
 * Club accountability pairing — shared by every skill in Pulse and Prime.
 *
 * A member has one accountability partner for their club, not one per skill, so
 * the pair lives here instead of inside each skill module. Lesson state is
 * keyed by the pair document's id, so an adopted pair keeps its original id and
 * existing progress stays valid.
 *
 * Prime runs the same flows on its own pairs: the club is read from the request
 * path, so `/api/prime/**` can only ever link Prime members to each other while
 * `/api/pulse/**` keeps working exactly as before.
 *
 * Pairs created before this module lived in `pulse_stress_pairs`. Those rows
 * are read as a fallback and adopted on first touch; codes still pending there
 * stay redeemable, so nothing has to migrate in one go. Legacy rows carry no
 * `club`, which is what a Pulse query treats them as.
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

/** Clubs that share these skill flows. `pulse` is the default everywhere. */
export type PartnerClub = "pulse" | "prime";
const DEFAULT_CLUB: PartnerClub = "pulse";

const CLUB_LABEL: Record<PartnerClub, string> = { pulse: "Pulse", prime: "Prime" };

/**
 * Pairs and invites written before clubs existed have no `club` field, so a
 * Pulse lookup has to accept them. Prime only sees rows tagged for it.
 */
function clubQuery(club: PartnerClub) {
  return club === DEFAULT_CLUB ? { $in: [DEFAULT_CLUB, null] } : club;
}

/**
 * Prime runs the same flows on its own pairs: the club travels with the client
 * request (`?club=prime`) instead of the URL, so the app can reuse the Pulse
 * endpoints and one set of screens.
 */
export function partnerClubOf(request: NextRequest): PartnerClub {
  const asked = request.nextUrl.searchParams.get("club");
  return asked === "prime" ? "prime" : DEFAULT_CLUB;
}

const INVITE_DAYS = 7;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export type PulsePairRow = {
  _id: ObjectId;
  memberA: string;
  memberB: string;
  status: string;
  createdAt?: Date;
};

export type PulseMember = { db: Db; user: any; club: PartnerClub };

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

/** Session, account and an active membership in the club serving the request. */
export async function requirePulseMember(
  request: NextRequest,
): Promise<PulseMember | { response: Response }> {
  const club = partnerClubOf(request);
  const session = await resolveSession(request);
  if (!session) return { response: errorJson("Sign in to use this skill.", 401) };
  const db = await getDb();
  const user = await resolveUserDoc(db, session.id);
  if (!user) return { response: errorJson("Your account could not be found.", 401) };
  const membership = await getLatestMembership(user._id.toString());
  if (membership?.status !== "active" || membership.clubSlug !== club) {
    return {
      response: errorJson(`This skill is for active ${CLUB_LABEL[club]} Club members.`, 403),
    };
  }
  await ensurePulsePairIndexes(db);
  return { db, user, club };
}

function isActiveFilter(userId: string, club: PartnerClub) {
  return {
    status: "active",
    club: clubQuery(club),
    $or: [{ memberA: userId }, { memberB: userId }],
  };
}

/**
 * The member's accountability partner for their club, whichever collection
 * holds it. A legacy row is copied into the shared collection with its id
 * unchanged so every skill resolves the same pair key and no lesson state is
 * orphaned.
 */
export async function getPulsePairRow(
  db: Db,
  userId: string,
  club: PartnerClub = DEFAULT_CLUB,
): Promise<PulsePairRow | null> {
  const shared = (await db
    .collection(PULSE_PAIRS)
    .findOne(isActiveFilter(userId, club))) as PulsePairRow | null;
  if (shared) return shared;
  if (club !== DEFAULT_CLUB) return null;

  const legacy = (await db
    .collection(LEGACY_PAIRS)
    .findOne(isActiveFilter(userId, club))) as PulsePairRow | null;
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

async function activePairCount(
  db: Db,
  userId: string,
  club: PartnerClub = DEFAULT_CLUB,
): Promise<number> {
  if (club !== DEFAULT_CLUB) {
    return db.collection(PULSE_PAIRS).countDocuments(isActiveFilter(userId, club));
  }
  const [shared, legacy] = await Promise.all([
    db.collection(PULSE_PAIRS).countDocuments(isActiveFilter(userId, club)),
    db.collection(LEGACY_PAIRS).countDocuments(isActiveFilter(userId, club)),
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

export async function getPulsePairState(
  db: Db,
  user: any,
  club: PartnerClub = DEFAULT_CLUB,
): Promise<PulsePairState> {
  const me = user._id.toString();
  const pair = await getPulsePairRow(db, me, club);
  let partnerName: string | null = null;
  if (pair) {
    const partnerId = pair.memberA === me ? pair.memberB : pair.memberA;
    const partner = await resolveUserDoc(db, partnerId);
    partnerName = partner ? userDisplayName(partner) : "Your partner";
  }
  const live = {
    ownerId: me,
    status: "pending" as const,
    club: clubQuery(club),
    expiresAt: { $gt: now() },
  };
  const shared = await db.collection(PULSE_INVITES).find(live).toArray();
  const legacy =
    club === DEFAULT_CLUB ? await db.collection(LEGACY_INVITES).find(live).toArray() : [];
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
  const { db, user, club } = base;
  const me = user._id.toString();
  const pair = await getPulsePairRow(db, me, club);
  if (!pair) return null;
  const iAmA = pair.memberA === me;
  return {
    db,
    user,
    club,
    couple: pair,
    me,
    iAmA,
    spouseId: (iAmA ? pair.memberB : pair.memberA) as string,
    coupleId: pair._id.toString(),
  };
}

export async function createPulseInvite(
  db: Db,
  userId: string,
  club: PartnerClub = DEFAULT_CLUB,
): Promise<string> {
  if (await getPulsePairRow(db, userId, club)) {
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
        club,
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
  club: PartnerClub = DEFAULT_CLUB,
): Promise<{ ownerName: string }> {
  const label = CLUB_LABEL[club];
  const code = String(rawCode || "").replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 6);
  if (code.length !== 6) throw new Error(`Enter the six-character code from a ${label} member.`);
  const me = user._id.toString();

  // Codes issued before pairing was shared still live in the legacy collection.
  const codeFilter = { code, status: "pending", club: clubQuery(club) };
  const [sharedPending, legacyPending] = await Promise.all([
    db.collection(PULSE_INVITES).findOne(codeFilter) as Promise<any>,
    club === DEFAULT_CLUB
      ? (db.collection(LEGACY_INVITES).findOne(codeFilter) as Promise<any>)
      : Promise.resolve(null),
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
    if (ownerMembership?.status !== "active" || ownerMembership.clubSlug !== club) {
      throw new Error(`The inviter must be an active ${label} Club member.`);
    }
    if (await getPulsePairRow(db, me, club)) {
      throw new Error("You already have an accountability partner.");
    }
    if (await getPulsePairRow(db, ownerId, club)) {
      throw new Error("That member already has an accountability partner.");
    }

    const owner = await resolveUserDoc(db, ownerId);
    const ownerName = owner ? userDisplayName(owner) : "your partner";
    const pairId = new ObjectId();
    await pairs.insertOne({
      _id: pairId,
      memberA: ownerId,
      memberB: me,
      club,
      status: "active",
      createdAt: now(),
    });
    pairCreated = true;

    // Guard against two invites from the same member being accepted at once.
    const [ownerPairs, myPairs] = await Promise.all([
      activePairCount(db, ownerId, club),
      activePairCount(db, me, club),
    ]);
    if (ownerPairs > 1 || myPairs > 1) {
      await pairs.deleteOne({ _id: pairId });
      pairCreated = false;
      throw new Error("That member just linked with someone else. Please try again.");
    }

    // Any other codes either member shared for this club are now moot.
    const mootTargets = club === DEFAULT_CLUB ? [PULSE_INVITES, LEGACY_INVITES] : [PULSE_INVITES];
    for (const target of mootTargets) {
      void db
        .collection(target)
        .updateMany(
          {
            _id: { $ne: invite._id },
            status: "pending",
            club: clubQuery(club),
            ownerId: { $in: [ownerId, me] },
          },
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

export async function cancelPulseInvite(
  db: Db,
  userId: string,
  invitationId: string,
  club: PartnerClub = DEFAULT_CLUB,
): Promise<void> {
  if (!ObjectId.isValid(invitationId)) throw new Error("Invitation id is invalid.");
  const id = new ObjectId(invitationId);
  const targets = club === DEFAULT_CLUB ? [PULSE_INVITES, LEGACY_INVITES] : [PULSE_INVITES];
  for (const collection of targets) {
    const result = await db.collection(collection).updateOne(
      { _id: id, ownerId: userId, status: "pending", club: clubQuery(club) },
      { $set: { status: "cancelled" } },
    );
    if (result.matchedCount === 1) return;
  }
  throw new Error("Invitation not found or no longer pending.");
}

export async function removePulsePartner(
  db: Db,
  userId: string,
  club: PartnerClub = DEFAULT_CLUB,
): Promise<void> {
  const pair = await getPulsePairRow(db, userId, club);
  if (!pair) throw new Error("No accountability partner link found.");
  const ended = { $set: { status: "ended", endedAt: now(), endedBy: userId } };
  await db.collection(PULSE_PAIRS).updateOne({ _id: pair._id }, ended);
  await db.collection(LEGACY_PAIRS).updateOne({ _id: pair._id }, ended);
}
