/**
 * Spark Club: Couple Vision and 5-Year Goals — shared data model helpers.
 *
 * Central access point for every collection the skill depends on, plus small
 * validation / normalization helpers used by the API routes. MongoDB is used
 * schemalessly, so these helpers act as the single source of truth for document
 * shape instead of an ODM.
 *
 * Privacy rule (section 6 of the spec): only the two spouses in a couple may
 * read their couple's answers, vision and goals. Every read route must verify
 * the requesting user belongs to the couple before returning content. Unrevealed
 * answers are never sent to the non-submitting spouse.
 */

import { ObjectId, type Db } from "mongodb";
import { getDb } from "./mongodb";

// ---------------------------------------------------------------------------
// Collection names
// ---------------------------------------------------------------------------

export const COUPLES_COLLECTION = "couples";
export const COUPLE_INVITATIONS_COLLECTION = "couple_invitations";
export const SEASON_CALENDAR_COLLECTION = "season_calendar";
export const LESSON_CONTENT_COLLECTION = "lesson_content";
export const LESSON_PROGRESS_COLLECTION = "lesson_progress";
export const PRIVATE_ANSWERS_COLLECTION = "private_answers";
export const REVEAL_STATE_COLLECTION = "reveal_state";
export const VISION_COLLECTION = "vision";
export const GOAL_MENU_COLLECTION = "goal_menu";
export const MILESTONE_CONFIG_COLLECTION = "milestone_config";
export const COUPLE_GOAL_COLLECTION = "couple_goal";
export const PROGRESS_UPDATES_COLLECTION = "progress_updates";
export const CONTRIBUTIONS_COLLECTION = "spark_contributions";

// Year 1 lessons 3–9 and the monthly routine (spec: lessons 3 to 9).
export const SPARK_CONFIG_COLLECTION = "spark_skill_config";
export const MONTHLY_CHECKS_COLLECTION = "spark_monthly_checks";
export const OUR_RULES_COLLECTION = "spark_our_rules";
export const MONEY_DATE_COLLECTION = "spark_money_date";
export const MIDSEASON_COLLECTION = "spark_midseason";
export const EXTRA_WAYS_COLLECTION = "spark_extra_ways";
export const PAPERWORK_COLLECTION = "spark_paperwork";
export const MENTOR_COLLECTION = "spark_mentor";
export const SEASON_SUMMARY_COLLECTION = "spark_season_summary";

// ---------------------------------------------------------------------------
// Status / lifecycle constants
// ---------------------------------------------------------------------------

export const COUPLE_STATUS = {
  PENDING: "pending",
  LINKED: "linked",
  ARCHIVED: "archived",
} as const;

export const INVITATION_STATUS = {
  PENDING: "pending",
  ACCEPTED: "accepted",
  CANCELLED: "cancelled",
  EXPIRED: "expired",
} as const;

export const LESSON_STATUS = {
  LOCKED: "locked",
  AVAILABLE: "available",
  IN_PROGRESS: "in_progress",
  COMPLETED: "completed",
} as const;

export const REVEAL_STATUS = {
  WAITING: "waiting",
  REVEALED: "revealed",
} as const;

export const COUPLE_GOAL_STATUS = {
  SUGGESTED: "suggested",
  AGREED: "agreed",
} as const;

export const GOAL_MENU_ITEMS = [
  { id: "buy_our_first_car", title: "Buy our first car", description: "Save to buy a car" },
  { id: "build_our_home", title: "Build our home", description: "Build a house, or a major renovation" },
  { id: "buy_a_stand", title: "Buy a stand", description: "A residential plot" },
  { id: "buy_a_rental_property", title: "Buy a rental property", description: "A property that earns us income" },
  { id: "start_and_grow_our_business", title: "Start and grow our business", description: "Capital to start a business and grow it" },
  { id: "build_our_retirement_fund", title: "Build our retirement fund", description: "Save for retirement" },
  { id: "fund_our_childs_education", title: "Fund our child's education", description: "Save for our child's school and university" },
  { id: "fund_our_further_studies", title: "Fund our further studies", description: "A diploma or degree" },
] as const;

export const MILESTONE_CONFIG = [
  { phase: 1, name: "Foundation", endsYear: 2, share: 40 },
  { phase: 2, name: "Build", endsYear: 3, share: 60 },
  { phase: 3, name: "Grow", endsYear: 4, share: 80 },
  { phase: 4, name: "Review and renew", endsYear: 5, share: 100 },
] as const;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function coupleId(): string {
  return new ObjectId().toHexString();
}

// No 0/O/1/I/L: those are the glyphs people mistype on an invitation code.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function shortCode(): string {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

/** Strip formatting from a code someone typed or pasted. */
export function normalizeInviteCode(value: unknown): string {
  return String(value ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/**
 * Fold visually ambiguous glyphs so codes minted before the alphabet change
 * (which could contain O/0/I/1/L) still match what the spouse types.
 */
export function canonicalInviteCode(value: unknown): string {
  return normalizeInviteCode(value)
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
}

export function isObjectId(value: string): boolean {
  try {
    return ObjectId.isValid(value);
  } catch {
    return false;
  }
}

export function toObjectId(value: string): ObjectId {
  return new ObjectId(value);
}

export function now(): Date {
  return new Date();
}

/** Resolve a user's internal `_id` from either `id` or `_id`. */
export async function resolveUserDoc(db: Db, id: string) {
  const byId = await db.collection("user").findOne({ id });
  if (byId) return byId;
  if (isObjectId(id)) {
    return db.collection("user").findOne({ _id: new ObjectId(id) });
  }
  return null;
}

/** Display name of a user doc. */
export function userDisplayName(user: any): string {
  return user?.name ?? user?.email ?? "Spouse";
}

/**
 * Month number (1-12) for the given date, used for season calendar lookups.
 */
export function monthOf(date: Date): number {
  return date.getMonth() + 1;
}

/** First day of the month at midnight UTC. */
export function startOfMonth(date: Date): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  return d;
}

/** Add whole calendar months to a date. */
export function addMonths(date: Date, months: number): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, date.getUTCDate()));
}

/** Number of whole calendar months between two dates (inclusive of start, exclusive of end). */
export function monthsBetween(start: Date, end: Date): number {
  return (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + (end.getUTCMonth() - start.getUTCMonth());
}

/** Plan year number (1-5) based on the couple's plan start date and a reference date. */
export function planYearFor(planStart: Date, reference: Date): number {
  const m = monthsBetween(planStart, reference) + 1;
  if (m < 1) return 1;
  if (m > 5) return 5;
  return m;
}

/** First day of March for the plan year that contains `reference`. Plan years advance each March. */
export function seasonStartOf(reference: Date): Date {
  const y = reference.getUTCFullYear();
  const march = new Date(Date.UTC(y, 2, 1)); // March 1
  if (reference < march) return new Date(Date.UTC(y - 1, 2, 1));
  return march;
}

/**
 * Is the given date within the December–February summer break?
 * Temporarily disabled so the season stays open through December–February.
 * Re-enable by restoring the month check:
 *   const m = date.getMonth(); return m === 11 || m === 0 || m === 1;
 */
export function isSummerBreak(_date: Date): boolean {
  return false;
}

/** The season key (year the season started in March) for a reference date. */
export function currentSeasonKey(reference: Date = now()): string {
  return String(seasonStartOf(reference).getUTCFullYear());
}

/** Mark a couple's lesson complete for a season (idempotent). */
export async function markLessonCompleted(
  db: Db,
  coupleId: string,
  lessonId: string,
  season: string,
): Promise<void> {
  const ts = now();
  await db.collection(LESSON_PROGRESS_COLLECTION).updateOne(
    { coupleId, lessonId, season },
    {
      $set: { status: LESSON_STATUS.COMPLETED, completedAt: ts, updatedAt: ts },
      $setOnInsert: { createdAt: ts },
    },
    { upsert: true },
  );
}