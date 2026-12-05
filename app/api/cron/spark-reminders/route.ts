import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import {
  COUPLES_COLLECTION,
  COUPLE_GOAL_COLLECTION,
  COUPLE_STATUS,
  LESSON_PROGRESS_COLLECTION,
  LESSON_STATUS,
  PRIVATE_ANSWERS_COLLECTION,
  PROGRESS_UPDATES_COLLECTION,
  currentSeasonKey,
} from "@/lib/couple";
import { notifyUser } from "@/lib/spark-notify";
import { withCpuTiming } from "@/lib/api-timing";

/**
 * Spark Club reminder cron.
 *
 * - Monthly progress prompt (June, August, September, October) from the 5th,
 *   at most one reminder per couple per month, only when no update exists yet.
 * - Lesson unlock notice for Lesson 1 (March) and Lesson 2 (April), once per
 *   couple per season.
 *
 * Nothing is sent outside the season (December–February is the summer break).
 */

const TIME_ZONE = "Africa/Lusaka";
const PROGRESS_MONTHS = new Set([6, 8, 9, 10]);
const LESSON_BY_MONTH: Record<number, string> = { 3: "lesson-1", 4: "lesson-2" };
const CLAIMS_COLLECTION = "spark_reminder_claims";

function localParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
  };
}

function monthBounds(year: number, month: number) {
  const pad = (value: number) => String(value).padStart(2, "0");
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return {
    start: new Date(`${year}-${pad(month)}-01T00:00:00+02:00`),
    end: new Date(`${nextYear}-${pad(nextMonth)}-01T00:00:00+02:00`),
  };
}

async function claim(db: any, key: string): Promise<boolean> {
  const result = await db.collection(CLAIMS_COLLECTION).updateOne(
    { _id: key },
    { $setOnInsert: { createdAt: new Date() } },
    { upsert: true },
  );
  return Boolean(result.upsertedCount);
}

async function handleGet(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") || "";
  const isVercelCron = request.headers.get("x-vercel-cron") === "1";
  const hasSecret = Boolean(secret) && auth === `Bearer ${secret}`;
  const authorized = secret ? hasSecret : isVercelCron;
  if (!authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const db = await getDb();
    const today = localParts(new Date());
    const season = currentSeasonKey(new Date());

    if (today.month === 12 || today.month === 1 || today.month === 2) {
      return NextResponse.json({ skipped: "summer break" });
    }

    const lessonId = LESSON_BY_MONTH[today.month] || null;
    const progressReminderDue = PROGRESS_MONTHS.has(today.month) && today.day >= 5;
    const { start: monthStart, end: monthEnd } = monthBounds(today.year, today.month);

    let progressReminders = 0;
    let lessonNotices = 0;
    let cursor: unknown = null;
    const PAGE_SIZE = 200;

    while (true) {
      const couples = await db
        .collection(COUPLES_COLLECTION)
        .find(
          {
            status: COUPLE_STATUS.LINKED,
            ...(cursor ? { _id: { $gt: cursor } } : {}),
          },
          { projection: { spouseA: 1, spouseB: 1, planYearStart: 1 } },
        )
        .sort({ _id: 1 })
        .limit(PAGE_SIZE)
        .toArray();
      if (!couples.length) break;
      cursor = couples[couples.length - 1]._id;

      for (const couple of couples) {
        const coupleId = String(couple._id);
        const spouses = [String(couple.spouseA || ""), String(couple.spouseB || "")].filter(Boolean);
        if (!spouses.length) continue;

        if (lessonId) {
          const key = `lesson:${coupleId}:${season}:${lessonId}`;
          if (await claim(db, key)) {
            const progress = await db.collection(LESSON_PROGRESS_COLLECTION).findOne({
              coupleId,
              lessonId,
              season,
            });
            if (progress?.status !== LESSON_STATUS.COMPLETED) {
              const title = "This month's lesson is ready";
              const body = "Open Spark Club to read this month's lesson and do the action together.";
              const data = {
                section: "spark",
                route: "/spark",
                sparkLesson: lessonId,
                season,
                kind: "lesson_unlock",
              };
              await Promise.all(spouses.map((spouseId) => notifyUser(db, spouseId, {
                type: "spark_lesson_ready",
                title,
                body,
                data,
              })));
              lessonNotices++;
            }
          }
        }

        if (progressReminderDue) {
          const goal = await db.collection(COUPLE_GOAL_COLLECTION).findOne(
            { coupleId, status: "agreed" },
            { projection: { _id: 1 } },
          );
          if (!goal) continue;

          const existing = await db.collection(PROGRESS_UPDATES_COLLECTION).findOne(
            { coupleId, createdAt: { $gte: monthStart, $lt: monthEnd } },
            { projection: { _id: 1 } },
          );
          if (existing) continue;

          const key = `progress:${coupleId}:${today.year}-${String(today.month).padStart(2, "0")}`;
          if (!(await claim(db, key))) continue;

          const title = "Monthly progress update";
          const body = "Take one minute to update the total you have set aside toward your 5-year goal.";
          const data = {
            section: "spark",
            route: "/spark/progress",
            kind: "progress_reminder",
          };
          await Promise.all(spouses.map((spouseId) => notifyUser(db, spouseId, {
            type: "spark_progress_reminder",
            title,
            body,
            data,
          })));
          progressReminders++;
        }
      }

      if (couples.length < PAGE_SIZE) break;
    }

    // One spouse submitted and the other has not: nudge the one who has not,
    // first after 3 days, at most 3 times, at least 3 days apart (spec §7.4).
    const NUDGE_INTERVAL_DAYS = 3;
    const MAX_NUDGES = 3;
    let answerNudges = 0;

    const pending = await db
      .collection(PRIVATE_ANSWERS_COLLECTION)
      .aggregate([
        { $match: { season, submitted: true, submittedAt: { $type: "date" } } },
        {
          $group: {
            _id: { coupleId: "$coupleId", lessonId: "$lessonId" },
            spouses: { $addToSet: "$spouseId" },
            firstSubmittedAt: { $min: "$submittedAt" },
          },
        },
        { $match: { spouses: { $size: 1 } } },
      ])
      .toArray();

    for (const group of pending) {
      const firstAt = new Date(group.firstSubmittedAt).getTime();
      if (!Number.isFinite(firstAt)) continue;
      const days = Math.floor((Date.now() - firstAt) / 86_400_000);
      const due = Math.min(MAX_NUDGES, Math.floor(days / NUDGE_INTERVAL_DAYS));
      if (due < 1) continue;

      const coupleId = String(group._id.coupleId);
      const lessonId = String(group._id.lessonId);
      let nudgeNumber = 0;
      for (let n = due; n >= 1; n--) {
        if (await claim(db, `nudge:${coupleId}:${season}:${lessonId}:${n}`)) {
          nudgeNumber = n;
          break;
        }
      }
      if (!nudgeNumber) continue;

      const submitter = String(group.spouses[0] || "");
      const couple = await db.collection(COUPLES_COLLECTION).findOne(
        { status: COUPLE_STATUS.LINKED, $or: [{ spouseA: submitter }, { spouseB: submitter }] },
        { projection: { spouseA: 1, spouseB: 1 } },
      );
      if (!couple) continue;
      const other = String(couple.spouseA) === submitter ? String(couple.spouseB) : String(couple.spouseA);
      if (!other) continue;

      await notifyUser(db, other, {
        type: "spark_answers_reminder",
        title: "Your spouse is waiting for your answers",
        body: "Submit your answers so you can both see your results together.",
        data: { sparkLesson: lessonId, season },
      });
      answerNudges++;
    }

    return NextResponse.json({
      month: `${today.year}-${String(today.month).padStart(2, "0")}`,
      day: today.day,
      lessonId,
      progressReminders,
      lessonNotices,
      answerNudges,
    });
  } catch (error) {
    console.error("[cron] spark reminders failed", error);
    return NextResponse.json({ error: "Failed to send Spark reminders" }, { status: 500 });
  }
}

export const GET = withCpuTiming("cron/spark-reminders.GET", handleGet);
