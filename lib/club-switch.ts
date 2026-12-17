import { ObjectId } from "mongodb";
import { getDb } from "./mongodb";
import { supabaseRpc } from "./supabase-rpc";
import { clearTeamsMineCache } from "./mobile-content-cache";

/**
 * Club change — retiring an active membership and clearing everything that was
 * built on it, so the member can register for another club from scratch.
 *
 * The age ladder (`promoteIfAgedOut` in club-join.ts) is the only other path
 * that moves a member between clubs, and it follows the same rule: the old row
 * is claimed atomically and marked `graduated`, and a fresh membership ID is
 * issued by the normal join call. A change here only retires and purges — the
 * new membership always comes from `createClubJoinApplication`, so validation,
 * admin notification and cache clearing stay in one place.
 *
 * What the member keeps lives on the account, not the club: prayer streaks and
 * history, cases, requests they were assigned, orders, giving, bookmarks, push
 * registrations. None of those appear in GROUPS below.
 */

const MEMBERSHIPS = "club_join_applications";

/** Couple-owned records — every one of these is keyed by `coupleId`. */
const COUPLE_OWNED = [
  "lesson_progress",
  "private_answers",
  "reveal_state",
  "vision",
  "couple_goal",
  "progress_updates",
  "spark_contributions",
  "spark_monthly_checks",
  "spark_our_rules",
  "spark_money_date",
  "spark_midseason",
  "spark_extra_ways",
  "spark_paperwork",
  "spark_mentor",
  "spark_season_summary",
  "spark_lesson_state",
  "spark_skill_artifacts",
  "spark_stress_nudge",
];

type Filter = Record<string, unknown>;

type Group = {
  key: string;
  /** The line the member reads on the warning screen. */
  label: string;
  detail: string;
  /** Rows stamped with the member's own id. */
  byUser?: string[];
  /** Rows where the member can sit on either side of a two-way link. */
  byPair?: { collection: string; fields: [string, string] }[];
  /** Rows that only exist once a couple id is known. */
  byCouple?: string[];
  /** Spark notifications are user rows with a section marker. */
  sparkNotifications?: boolean;
};

/**
 * Ordered exactly as the warning screen shows it. The preview and the wipe both
 * walk this one list, so the numbers a member confirms can't drift from what
 * actually gets deleted.
 */
const GROUPS: Group[] = [
  {
    key: "partner",
    label: "Your partner and everything you built together",
    detail: "Couple link, vision, goals, private lesson answers, check-ins, invites",
    byPair: [
      { collection: "couple_invitations", fields: ["inviterId", "inviterId"] },
      { collection: "couples", fields: ["spouseA", "spouseB"] },
      { collection: "pulse_accountability_links", fields: ["ownerId", "partnerId"] },
      // An invite row names both sides: whoever shared the code and whoever
      // redeemed it, so a member leaving takes both directions with them.
      { collection: "pulse_invites", fields: ["ownerId", "acceptedBy"] },
      { collection: "pulse_stress_invites", fields: ["ownerId", "acceptedBy"] },
    ],
    byCouple: COUPLE_OWNED,
    sparkNotifications: true,
  },
  {
    key: "accountability",
    label: "Your accountability pairing",
    detail: "Assigned partner, pair history and the shared plan",
    byPair: [
      { collection: "pulse_pairs", fields: ["memberA", "memberB"] },
      { collection: "pulse_stress_pairs", fields: ["memberA", "memberB"] },
    ],
    byUser: ["pulse_vision_goal"],
  },
  {
    key: "skills",
    label: "Club skill progress and honor badges",
    detail: "Every level, module tick and badge earned through the club",
    byUser: ["skill_progress", "module_progress", "honor_progress"],
  },
  {
    key: "team",
    label: "Your team spot",
    detail: "Squad registration, position and roster listing",
    byUser: ["sports_registrations"],
  },
  {
    key: "induction",
    label: "Club induction and sign-up records",
    detail: "Induction start and due dates, plus any legacy club registration",
    byUser: ["onboarding_induction", "club_registrations"],
  },
];

function hexId(value: string): ObjectId | null {
  return ObjectId.isValid(value) ? new ObjectId(value) : null;
}

/**
 * Rows are stamped with either better-auth `user.id` or the Mongo `_id` hex
 * depending on which route wrote them — `resolveUser` hands back the former
 * while the couple and Pulse flows write `user._id.toString()` — so every filter
 * has to match both. A better-auth id is not a hex, so the account's own `_id`
 * is read from the user document rather than derived from the incoming id.
 */
async function memberIdVariants(db: any, userId: string): Promise<string[]> {
  const user = await db
    .collection("user")
    .findOne(
      { $or: [{ id: userId }, ...(hexId(userId) ? [{ _id: hexId(userId) }] : [])] },
      { projection: { id: 1, _id: 1 } },
    );
  const ids = new Set<string>([userId]);
  if (user?.id) ids.add(String(user.id));
  if (user?._id) ids.add(String(user._id));
  if (hexId(userId)) ids.add(hexId(userId)!.toHexString());
  return [...ids];
}

const ownedBy = (ids: string[], field: string): Filter => ({ [field]: { $in: ids } });

const ownedByEither = (ids: string[], [a, b]: [string, string]): Filter =>
  a === b ? ownedBy(ids, a) : { $or: [ownedBy(ids, a), ownedBy(ids, b)] };

type Scope = {
  ids: string[];
  coupleIds: string[];
};

function targetsFor(group: Group, { ids, coupleIds }: Scope) {
  const targets: { collection: string; filter: Filter }[] = [
    ...(group.byUser ?? []).map((collection) => ({
      collection,
      filter: ownedBy(ids, "userId"),
    })),
    ...(group.byPair ?? []).map(({ collection, fields }) => ({
      collection,
      filter: ownedByEither(ids, fields),
    })),
  ];
  if (coupleIds.length) {
    for (const collection of group.byCouple ?? []) {
      targets.push({ collection, filter: ownedBy(coupleIds, "coupleId") });
    }
  }
  if (group.sparkNotifications) {
    targets.push({
      collection: "notifications",
      filter: { ...ownedBy(ids, "userId"), "data.section": "spark" },
    });
  }
  return targets;
}

/** Shared enumeration for both the count pass and the delete pass. */
async function walk(
  scope: Scope,
  run: (collection: string, filter: Filter) => Promise<number>,
): Promise<{ counts: Map<string, number>; total: number }> {
  const counts = new Map<string, number>();
  let total = 0;
  for (const group of GROUPS) {
    let count = 0;
    for (const { collection, filter } of targetsFor(group, scope)) {
      count += await run(collection, filter);
    }
    counts.set(group.key, count);
    total += count;
  }
  return { counts, total };
}

/**
 * Couple-owned rows are filed under the `couples` document id, but the skills
 * that run without a partner (Anchor's solo mode) file theirs under the member's
 * own id — so both belong to the member leaving and both have to be swept.
 */
async function resolveScope(db: any, ids: string[]): Promise<Scope> {
  const couples = await db
    .collection("couples")
    .find(ownedByEither(ids, ["spouseA", "spouseB"]), { projection: { _id: 1 } })
    .toArray();
  return { ids, coupleIds: [...new Set([...ids, ...couples.map((c: any) => String(c._id))])] };
}

export type ClubSwitchPreview = {
  from: {
    clubSlug: string;
    clubName: string;
    reference: string;
    joinedAt: string | null;
  };
  groups: { key: string; label: string; detail: string; count: number }[];
  records: number;
  protectedItems: string[];
  nextStep: string;
};

/**
 * What a club change would remove — counted only, nothing is deleted. The
 * warning screen shows these numbers before the member confirms.
 */
export async function previewClubSwitch(userId: string): Promise<ClubSwitchPreview> {
  const db = await getDb();
  const ids = await memberIdVariants(db, userId);
  const membership = await db
    .collection(MEMBERSHIPS)
    .findOne({ userId: { $in: ids }, status: "active" }, { sort: { createdAt: -1 } });
  if (!membership) {
    throw httpError(404, "You don't have an active club membership to change.");
  }

  const scope = await resolveScope(db, ids);
  const { counts, total } = await walk(scope, (collection, filter) =>
    db.collection(collection).countDocuments(filter),
  );

  return {
    from: {
      clubSlug: String(membership.clubSlug ?? ""),
      clubName: String(membership.clubName || membership.clubSlug || ""),
      reference: String(membership.reference ?? ""),
      joinedAt: membership.createdAt ? new Date(membership.createdAt).toISOString() : null,
    },
    groups: GROUPS.map((g) => ({
      key: g.key,
      label: g.label,
      detail: g.detail,
      count: counts.get(g.key) ?? 0,
    })),
    records: total,
    protectedItems: [
      "Prayer streaks, history and reminders",
      "Cases, and any request assigned to you",
      "Orders, giving and sponsorships",
      "Bible notes, bookmarks and saved items",
      "Your account, profile and signed-in devices",
    ],
    nextStep:
      "You leave this club right away, then register for the new one like a new member and get a new membership ID.",
  };
}

export type ClubSwitchResult = {
  retired: { clubSlug: string; reference: string };
  deleted: Record<string, number>;
  records: number;
  withdrawnServices: number;
};

/**
 * Retires the active membership and deletes everything built on it. The caller
 * names the club they are leaving, so a confirm press queued against a stale
 * preview can't wipe a membership the member didn't mean to change.
 *
 * Order matters: the row is claimed first, which drops the member out of the
 * club (and out of club push fan-out, which reads active members) before any
 * record disappears, and makes a second tap a no-op instead of a second wipe.
 */
export async function executeClubSwitch(
  userId: string,
  confirmClubSlug: string,
): Promise<ClubSwitchResult> {
  const db = await getDb();
  const ids = await memberIdVariants(db, userId);
  const membership = await db
    .collection(MEMBERSHIPS)
    .findOne({ userId: { $in: ids }, status: "active" }, { sort: { createdAt: -1 } });
  if (!membership) {
    throw httpError(404, "You don't have an active club membership to change.");
  }

  const clubSlug = String(membership.clubSlug ?? "");
  const requested = String(confirmClubSlug ?? "").trim().toLowerCase();
  if (requested !== clubSlug) {
    throw httpError(
      409,
      `This warning was prepared for ${clubSlug || "your club"} — reload it and confirm again.`,
    );
  }

  const now = new Date();
  const claim = await db.collection(MEMBERSHIPS).updateOne(
    { _id: membership._id, status: "active", switchedAt: { $exists: false } },
    {
      $set: {
        status: "graduated",
        switchReason: "club_change",
        switchedAt: now,
        updatedAt: now,
      },
    },
  );
  if (claim.modifiedCount === 0) {
    throw httpError(409, "Your membership already changed — refresh and try again.");
  }

  const scope = await resolveScope(db, ids);
  const deleted: Record<string, number> = {};
  const { total } = await walk(scope, async (collection, filter) => {
    const res = await db.collection(collection).deleteMany(filter);
    deleted[collection] = (deleted[collection] ?? 0) + res.deletedCount;
    return res.deletedCount;
  });

  // A service the member took on goes back to the board instead of vanishing
  // with them, so whoever posted it still has an open listing. The board lives in
  // Postgres now, and `service_release_member` with no id means "the caller's own".
  const released = await supabaseRpc<{ released?: number }>(
    "service_release_member",
    {},
    userId,
  ).catch((err) => {
    // Losing the listing is not worth failing the switch over; the board keeps the
    // claim and an admin can release it.
    console.error("[club-switch] services were not released", err);
    return { released: 0 };
  });

  clearTeamsMineCache(userId);

  return {
    retired: { clubSlug, reference: String(membership.reference ?? "") },
    deleted,
    records: total,
    withdrawnServices: Number(released?.released ?? 0),
  };
}

function httpError(status: number, message: string) {
  const err: any = new Error(message);
  err.status = status;
  return err;
}
