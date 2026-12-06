import { NextRequest } from "next/server";
import {
  COUPLE_GOAL_COLLECTION,
  MONEY_DATE_COLLECTION,
  MONTHLY_CHECKS_COLLECTION,
  OUR_RULES_COLLECTION,
  currentSeasonKey,
  markLessonCompleted,
  monthOf,
  now,
} from "@/lib/couple";
import { errorJson, getSparkConfig, json, requireSparkCouple, routineNumbers } from "@/lib/spark-routine";
import { notifyUser } from "@/lib/spark-notify";

/** GET  /api/couple/moneydate   Lesson 4: schedule, guide and held history
 *  POST /api/couple/moneydate   schedule / hold / action
 */

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function heldState(record: any) {
  if (!record) return { held: false, waiting: false };
  if (record.heldAt) return { held: true, waiting: false };
  const first = record.heldAtA || record.heldAtB;
  if (!first) return { held: false, waiting: false };
  const elapsed = Date.now() - new Date(first).getTime();
  return { held: elapsed >= SEVEN_DAYS_MS, waiting: true };
}

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA } = resolved;
    const config = await getSparkConfig(db);
    const season = currentSeasonKey();
    const month = monthOf(now());

    const [doc, goal, rulesDoc, check] = await Promise.all([
      db.collection(MONEY_DATE_COLLECTION).findOne({ coupleId, season }),
      db.collection(COUPLE_GOAL_COLLECTION).findOne({ coupleId }),
      db.collection(OUR_RULES_COLLECTION).findOne({ coupleId, season }),
      db.collection(MONTHLY_CHECKS_COLLECTION).findOne({ coupleId, season, month }),
    ]);

    const numbers = routineNumbers(goal, now(), config.statusTolerancePct);
    const records = (doc?.held || []).map((entry: any) => ({
      month: entry.month,
      held: heldState(entry).held,
      heldByMe: iAmA ? Boolean(entry.heldAtA) : Boolean(entry.heldAtB),
      heldBySpouse: iAmA ? Boolean(entry.heldAtB) : Boolean(entry.heldAtA),
      actionId: entry.actionId || null,
      winId: entry.winId || null,
    }));
    const thisMonth = (doc?.held || []).find((entry: any) => Number(entry.month) === month) || null;
    const state = heldState(thisMonth);

    // A single tap qualifies as held after seven days (see heldState), so the
    // lesson must close on that path too, not only when both spouses mark it.
    if (state.held && !doc?.lessonCompleted) {
      await markLessonCompleted(db, coupleId, "lesson-4", season);
      await db.collection(MONEY_DATE_COLLECTION).updateOne(
        { coupleId, season },
        { $set: { lessonCompleted: true } },
      );
    }

    return json({
      data: {
        season,
        month,
        schedule: doc?.schedule
          ? {
              day: doc.schedule.day,
              time: doc.schedule.time,
              lengthMinutes: doc.schedule.lengthMinutes,
              agreed: Boolean(doc.schedule.agreedByA && doc.schedule.agreedByB),
              agreedByMe: iAmA ? Boolean(doc.schedule.agreedByA) : Boolean(doc.schedule.agreedByB),
              agreedBySpouse: iAmA ? Boolean(doc.schedule.agreedByB) : Boolean(doc.schedule.agreedByA),
            }
          : null,
        heldThisMonth: state.held,
        heldByMe: thisMonth ? (iAmA ? Boolean(thisMonth.heldAtA) : Boolean(thisMonth.heldAtB)) : false,
        history: records,
        numbers,
        guide: {
          status: numbers.status,
          saved: numbers.amountSetAside,
          seasonTarget: numbers.seasonTarget,
          check: check
            ? { setbacks: check.setbacks || [], responseId: check.responseId || null }
            : null,
          rules: rulesDoc?.agreed ? rulesDoc.threats || [] : [],
          wins: config.moneyDateWins,
          actions: config.moneyDateActions,
        },
      },
    });
  } catch (error) {
    console.error("GET /api/couple/moneydate error:", error);
    return errorJson("Internal server error", 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA, spouseId } = resolved;
    const config = await getSparkConfig(db);
    const season = currentSeasonKey();
    const month = monthOf(now());
    const reference = now();
    const body = (await request.json().catch(() => ({}))) as {
      action?: "schedule" | "hold" | "action";
      day?: number;
      time?: string;
      lengthMinutes?: number;
      month?: number;
      actionId?: string;
      winId?: string;
    };

    if (body.action === "schedule") {
      const day = Number(body.day);
      const time = typeof body.time === "string" ? body.time.trim() : "";
      const lengthMinutes = Number(body.lengthMinutes) || 20;
      if (!Number.isInteger(day) || day < 1 || day > 28) return errorJson("Pick a day between 1 and 28", 400);
      if (!/^\d{1,2}:\d{2}$/.test(time)) return errorJson("Pick a time", 400);
      const existing = await db.collection(MONEY_DATE_COLLECTION).findOne({ coupleId, season });
      const previous = existing?.schedule;
      const changed =
        !previous || Number(previous.day) !== day || previous.time !== time || Number(previous.lengthMinutes) !== lengthMinutes;
      const myField = iAmA ? "schedule.agreedByA" : "schedule.agreedByB";
      const update: any = {
        "schedule.day": day,
        "schedule.time": time,
        "schedule.lengthMinutes": lengthMinutes,
        [myField]: true,
        updatedAt: reference,
      };
      if (changed) {
        update[iAmA ? "schedule.agreedByB" : "schedule.agreedByA"] = false;
      }
      const agreed =
        !changed &&
        Boolean(iAmA ? previous?.agreedByB : previous?.agreedByA);
      if (agreed) update["schedule.agreedAt"] = reference;

      await db.collection(MONEY_DATE_COLLECTION).updateOne(
        { coupleId, season },
        { $set: update, $setOnInsert: { coupleId, season, held: [], createdAt: reference } },
        { upsert: true },
      );
      await notifyUser(db, spouseId, {
        type: agreed ? "spark_agreed" : "spark_pending",
        title: agreed ? "Your money date is set" : "Choose your money date time",
        body: `Day ${day} at ${time}, ${lengthMinutes} minutes.`,
        data: { sparkLesson: "lesson-4" },
      });
      return json({ data: { ok: true, agreed } });
    }

    if (body.action === "hold") {
      const targetMonth = Number(body.month) || month;
      const doc = await db.collection(MONEY_DATE_COLLECTION).findOne({ coupleId, season });
      if (!doc?.schedule?.agreedByA || !doc?.schedule?.agreedByB) {
        return errorJson("Agree the schedule first", 409);
      }
      const record = (doc.held || []).find((entry: any) => Number(entry.month) === targetMonth);
      const myField = iAmA ? "heldAtA" : "heldAtB";
      if (!record) {
        await db.collection(MONEY_DATE_COLLECTION).updateOne(
          { coupleId, season },
          {
            $push: {
              held: {
                month: targetMonth,
                [myField]: reference,
                heldAt: null,
                createdAt: reference,
              },
            },
            $set: { updatedAt: reference },
          } as any,
        );
      } else {
        const next = { ...record, [myField]: record[myField] || reference };
        const held = Boolean(next.heldAtA && next.heldAtB);
        await db.collection(MONEY_DATE_COLLECTION).updateOne(
          { coupleId, season, "held.month": targetMonth },
          {
            $set: {
              [`held.$.${myField}`]: next[myField],
              "held.$.heldAt": held ? next.heldAt || reference : next.heldAt || null,
              updatedAt: reference,
            },
          },
        );
      }

      const after = await db.collection(MONEY_DATE_COLLECTION).findOne({ coupleId, season });
      const saved = (after?.held || []).find((entry: any) => Number(entry.month) === targetMonth);
      if (saved?.heldAt) {
        await markLessonCompleted(db, coupleId, "lesson-4", season);
        await notifyUser(db, spouseId, {
          type: "spark_agreed",
          title: "Money date marked held",
          body: "Open the guide together, celebrate one win and agree one action.",
          data: { sparkLesson: "lesson-4" },
        });
      } else {
        await notifyUser(db, spouseId, {
          type: "spark_pending",
          title: "Money date waiting for you",
          body: "Your spouse marked this month's money date as held.",
          data: { sparkLesson: "lesson-4" },
        });
      }
      return json({ data: { ok: true, held: Boolean(saved?.heldAt) } });
    }

    if (body.action === "action") {
      const targetMonth = Number(body.month) || month;
      const validActions = new Set(config.moneyDateActions.map((entry) => entry.id));
      const validWins = new Set(config.moneyDateWins.map((entry) => entry.id));
      const actionId = typeof body.actionId === "string" && validActions.has(body.actionId) ? body.actionId : null;
      const winId = typeof body.winId === "string" && validWins.has(body.winId) ? body.winId : null;
      if (!actionId && !winId) return errorJson("Choose a win or an action", 400);
      const doc = await db.collection(MONEY_DATE_COLLECTION).findOne({ coupleId, season });
      const hasRecord = (doc?.held || []).some((entry: any) => Number(entry.month) === targetMonth);
      if (!hasRecord) {
        await db.collection(MONEY_DATE_COLLECTION).updateOne(
          { coupleId, season },
          {
            $push: {
              held: {
                month: targetMonth,
                actionId,
                winId,
                heldAt: null,
                createdAt: reference,
              },
            },
            $set: { updatedAt: reference },
          } as any,
        );
      } else {
        await db.collection(MONEY_DATE_COLLECTION).updateOne(
          { coupleId, season, "held.month": targetMonth },
          {
            $set: {
              ...(actionId ? { "held.$.actionId": actionId } : {}),
              ...(winId ? { "held.$.winId": winId } : {}),
              updatedAt: reference,
            },
          },
        );
      }
      return json({ data: { ok: true } });
    }

    return errorJson("Unknown action", 400);
  } catch (error) {
    console.error("POST /api/couple/moneydate error:", error);
    return errorJson("Internal server error", 500);
  }
}
