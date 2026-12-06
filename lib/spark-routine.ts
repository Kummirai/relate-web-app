/**
 * Shared helpers for the Spark monthly routine and Lessons 3–9.
 *
 * Status is derived, never stored: the running total comes from the goal,
 * and "expected by now" / "season target" are recalculated from the plan
 * start each time. This keeps corrections to contributions consistent.
 */

import type { Db } from "mongodb";
import { NextRequest } from "next/server";
import { getDb } from "./mongodb";
import { resolveSession } from "./community-auth";
import {
  COUPLES_COLLECTION,
  COUPLE_GOAL_COLLECTION,
  SPARK_CONFIG_COLLECTION,
  isSummerBreak,
  monthOf,
  monthsBetween,
  now,
  resolveUserDoc,
  seasonStartOf,
} from "./couple";
import { SPARK_SKILL_CONFIG, ensureSparkDefaults } from "./spark-content";

export type SparkConfig = typeof SPARK_SKILL_CONFIG;

export async function requireSparkCouple(request: NextRequest) {
  const session = await resolveSession(request);
  if (!session) return null;
  const db = await getDb();
  const user = await resolveUserDoc(db, session.id);
  if (!user) return null;
  const couple = await db.collection(COUPLES_COLLECTION).findOne({
    $or: [{ spouseA: user._id.toString() }, { spouseB: user._id.toString() }],
    status: "linked",
  });
  if (!couple) return null;
  await ensureSparkDefaults(db);
  const me = user._id.toString();
  const iAmA = couple.spouseA === me;
  return {
    db,
    user,
    couple,
    me,
    iAmA,
    spouseId: (iAmA ? couple.spouseB : couple.spouseA) as string,
    coupleId: couple._id.toString(),
  };
}

export async function getSparkConfig(db: Db): Promise<SparkConfig> {
  const doc = await db.collection(SPARK_CONFIG_COLLECTION).findOne({ _id: "spark_skill_config" as any });
  if (!doc) return SPARK_SKILL_CONFIG;
  const { _id, createdAt, ...rest } = doc as any;
  return { ...SPARK_SKILL_CONFIG, ...rest };
}

export function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function errorJson(message: string, status = 400) {
  return json({ error: message }, status);
}

/** Whole months from the plan start to `reference`, counting the start month. */
export function monthsElapsed(planStart: Date | string, reference: Date = now(), cap = 60): number {
  const start = new Date(planStart);
  const months = monthsBetween(start, reference) + 1;
  return Math.min(cap, Math.max(0, months));
}

/** What the couple should have set aside by now (target × months ÷ 60). */
export function expectedByNow(targetAmount: number, planStart: Date | string, reference: Date = now()): number {
  if (!targetAmount) return 0;
  return Math.round((targetAmount * monthsElapsed(planStart, reference)) / 60);
}

/** What the couple should have set aside by 30 November of the season start year. */
export function seasonTarget(targetAmount: number, planStart: Date | string, reference: Date = now()): number {
  if (!targetAmount) return 0;
  const seasonYear = seasonStartOf(reference).getUTCFullYear();
  const nov30 = new Date(Date.UTC(seasonYear, 10, 30));
  const months = Math.min(60, Math.max(0, monthsBetween(new Date(planStart), nov30) + 1));
  return Math.round((targetAmount * months) / 60);
}

export type SavingsStatus = "ahead" | "on_track" | "behind";

export function statusFor(total: number, expected: number, tolerancePct: number): SavingsStatus {
  if (expected <= 0) return "on_track";
  const diffPct = ((total - expected) / expected) * 100;
  if (diffPct > tolerancePct) return "ahead";
  if (diffPct < -tolerancePct) return "behind";
  return "on_track";
}

/** Monthly amount still needed to finish on time. */
export function monthlyNeeded(
  targetAmount: number,
  amountSetAside: number,
  planEnd: Date | string,
  reference: Date = now(),
): number {
  const remaining = Math.max(0, targetAmount - amountSetAside);
  if (remaining <= 0) return 0;
  const monthsRemaining = Math.max(1, monthsBetween(reference, new Date(planEnd)));
  return Math.ceil(remaining / monthsRemaining);
}

export type GoalSnapshot = {
  menuOptionId: string;
  targetAmount: number;
  amountSetAside: number;
  monthlyAmount: number;
  planStart: string;
  planEnd: string;
  status: string;
  agreedByA: boolean;
  agreedByB: boolean;
};

export function goalSnapshot(goal: any): GoalSnapshot | null {
  if (!goal) return null;
  const targetAmount = Number(goal.targetAmount) || 0;
  const amountSetAside = Number(goal.amountSetAside) || 0;
  return {
    menuOptionId: goal.menuOptionId,
    targetAmount,
    amountSetAside,
    monthlyAmount: goal.planEnd
      ? monthlyNeeded(targetAmount, amountSetAside, new Date(goal.planEnd))
      : 0,
    planStart: goal.planStart,
    planEnd: goal.planEnd,
    status: goal.status,
    agreedByA: Boolean(goal.agreedByA),
    agreedByB: Boolean(goal.agreedByB),
  };
}

export async function getGoal(db: Db, coupleId: string) {
  return db.collection(COUPLE_GOAL_COLLECTION).findOne({ coupleId });
}

export type RoutineNumbers = {
  season: string;
  month: number;
  inBreak: boolean;
  planStart: string | null;
  targetAmount: number;
  amountSetAside: number;
  monthlyAmount: number;
  expectedByNow: number;
  seasonTarget: number;
  status: SavingsStatus;
  percentOfSeasonTarget: number;
  monthsElapsed: number;
  monthsRemaining: number;
};

export function routineNumbers(
  goal: any,
  reference: Date = now(),
  tolerancePct: number = SPARK_SKILL_CONFIG.statusTolerancePct,
): RoutineNumbers {
  const season = String(seasonStartOf(reference).getUTCFullYear());
  const month = monthOf(reference);
  if (!goal || !goal.targetAmount || !goal.planStart) {
    return {
      season,
      month,
      inBreak: isSummerBreak(reference),
      planStart: goal?.planStart ?? null,
      targetAmount: 0,
      amountSetAside: Number(goal?.amountSetAside) || 0,
      monthlyAmount: 0,
      expectedByNow: 0,
      seasonTarget: 0,
      status: "on_track",
      percentOfSeasonTarget: 0,
      monthsElapsed: 0,
      monthsRemaining: goal?.planEnd ? Math.max(0, monthsBetween(reference, new Date(goal.planEnd))) : 0,
    };
  }
  const targetAmount = Number(goal.targetAmount) || 0;
  const amountSetAside = Number(goal.amountSetAside) || 0;
  const expected = expectedByNow(targetAmount, goal.planStart, reference);
  const sTarget = seasonTarget(targetAmount, goal.planStart, reference);
  return {
    season,
    month,
    inBreak: isSummerBreak(reference),
    planStart: goal.planStart,
    targetAmount,
    amountSetAside,
    monthlyAmount: goal.planEnd ? monthlyNeeded(targetAmount, amountSetAside, new Date(goal.planEnd), reference) : 0,
    expectedByNow: expected,
    seasonTarget: sTarget,
    status: statusFor(amountSetAside, expected, tolerancePct),
    percentOfSeasonTarget: sTarget > 0 ? Math.min(100, Math.round((amountSetAside / sTarget) * 100)) : 0,
    monthsElapsed: monthsElapsed(goal.planStart, reference),
    monthsRemaining: goal.planEnd ? Math.max(0, monthsBetween(reference, new Date(goal.planEnd))) : 0,
  };
}

/** A lesson's calendar month (1–12) unlocks at the start of that month in the season year. */
export function lessonAvailability(month: number, reference: Date = now()) {
  const seasonYear = seasonStartOf(reference).getUTCFullYear();
  const unlock = new Date(Date.UTC(seasonYear, month - 1, 1));
  return { available: reference >= unlock, unlocksAt: unlock };
}
