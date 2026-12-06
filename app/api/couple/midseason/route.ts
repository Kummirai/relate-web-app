import { NextRequest } from "next/server";
import {
  COUPLE_GOAL_COLLECTION,
  MIDSEASON_COLLECTION,
  currentSeasonKey,
  markLessonCompleted,
  now,
} from "@/lib/couple";
import { errorJson, getSparkConfig, json, requireSparkCouple, routineNumbers } from "@/lib/spark-routine";
import { notifyUser } from "@/lib/spark-notify";

/** GET  /api/couple/midseason   Lesson 5: see numbers, private answers, agree status
 *  POST /api/couple/midseason   submit / status / fix / celebration
 */

type MidSeasonDoc = {
  answersA?: { goingWell: string[]; slowing: string[] };
  answersB?: { goingWell: string[]; slowing: string[] };
  statusId?: string;
  statusAgreedByA?: boolean;
  statusAgreedByB?: boolean;
  newTargetAmount?: number | null;
  fixId?: string | null;
  fixAgreedByA?: boolean;
  fixAgreedByB?: boolean;
  celebrationId?: string | null;
  celebrationAgreedByA?: boolean;
  celebrationAgreedByB?: boolean;
  agreed?: boolean;
};

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA } = resolved;
    const config = await getSparkConfig(db);
    const season = currentSeasonKey();
    const reference = now();
    const [goal, doc] = await Promise.all([
      db.collection(COUPLE_GOAL_COLLECTION).findOne({ coupleId }),
      db.collection(MIDSEASON_COLLECTION).findOne({ coupleId, season }),
    ]);
    const typed = (doc || {}) as MidSeasonDoc;
    const numbers = routineNumbers(goal, reference, config.statusTolerancePct);
    const mine = iAmA ? typed.answersA : typed.answersB;
    const theirs = iAmA ? typed.answersB : typed.answersA;
    const bothSubmitted = Boolean(typed.answersA && typed.answersB);
    const milestones = [25, 50, 75, 100].map((pct) => ({
      pct,
      amount: Math.round((numbers.seasonTarget * pct) / 100),
    }));
    const nextMilestone = milestones.find((entry) => entry.amount > numbers.amountSetAside) || null;

    return json({
      data: {
        season,
        numbers,
        nextMilestone,
        milestones,
        lists: {
          goingWell: config.goingWell,
          slowing: config.setbacks,
          statuses: config.midseasonStatuses,
          responses: config.responses,
          celebrations: config.celebrations,
        },
        myAnswers: mine || null,
        theirAnswers: bothSubmitted ? theirs || null : null,
        revealed: bothSubmitted,
        status: {
          statusId: typed.statusId || null,
          agreedByMe: iAmA ? Boolean(typed.statusAgreedByA) : Boolean(typed.statusAgreedByB),
          agreedBySpouse: iAmA ? Boolean(typed.statusAgreedByB) : Boolean(typed.statusAgreedByA),
          agreed: Boolean(typed.statusAgreedByA && typed.statusAgreedByB),
          newTargetAmount: typed.newTargetAmount ?? null,
        },
        fix: {
          id: typed.fixId || null,
          agreed: Boolean(typed.fixAgreedByA && typed.fixAgreedByB),
        },
        celebration: {
          id: typed.celebrationId || null,
          agreed: Boolean(typed.celebrationAgreedByA && typed.celebrationAgreedByB),
        },
        complete: Boolean(typed.agreed),
      },
    });
  } catch (error) {
    console.error("GET /api/couple/midseason error:", error);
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
    const reference = now();
    const body = (await request.json().catch(() => ({}))) as {
      action?: "submit" | "status" | "fix" | "celebration";
      goingWell?: string[];
      slowing?: string[];
      statusId?: string;
      targetAmount?: number | null;
      fixId?: string;
      celebrationId?: string;
    };

    await db.collection(MIDSEASON_COLLECTION).updateOne(
      { coupleId, season },
      { $setOnInsert: { coupleId, season, createdAt: reference } },
      { upsert: true },
    );
    const doc = (await db.collection(MIDSEASON_COLLECTION).findOne({ coupleId, season })) as MidSeasonDoc;
    const finish = async () => {
      const fresh = (await db.collection(MIDSEASON_COLLECTION).findOne({ coupleId, season })) as MidSeasonDoc;
      return finalize(db, coupleId, season, fresh || {});
    };

    if (body.action === "submit") {
      const validGoing = new Set(config.goingWell.map((entry) => entry.id));
      const validSlowing = new Set(config.setbacks.map((entry) => entry.id));
      const goingWell = Array.from(new Set((body.goingWell || []).filter((id) => validGoing.has(id)))).slice(0, 2);
      const slowing = Array.from(new Set((body.slowing || []).filter((id) => validSlowing.has(id)))).slice(0, 2);
      if (goingWell.length === 0) return errorJson("Pick what is going well", 400);
      const field = iAmA ? "answersA" : "answersB";
      await db.collection(MIDSEASON_COLLECTION).updateOne(
        { coupleId, season },
        { $set: { [field]: { goingWell, slowing }, updatedAt: reference } },
      );
      await finish();
      const other = iAmA ? doc.answersB : doc.answersA;
      await notifyUser(db, spouseId, {
        type: other ? "spark_reveal_ready" : "spark_pending",
        title: other ? "Your spouse answered. See your results." : "Your spouse is waiting on you",
        body: "Share what is going well and what is slowing you down.",
        data: { sparkLesson: "lesson-5" },
      });
      return json({ data: { ok: true, revealed: Boolean(other) } });
    }

    if (body.action === "status") {
      const validStatuses = new Set(config.midseasonStatuses.map((entry) => entry.id));
      const statusId = typeof body.statusId === "string" && validStatuses.has(body.statusId) ? body.statusId : "";
      if (!statusId) return errorJson("Choose a status", 400);
      const targetAmount =
        statusId === "needs_changing" &&
        body.targetAmount != null &&
        Number.isFinite(Number(body.targetAmount)) &&
        Number(body.targetAmount) > 0
          ? Math.round(Number(body.targetAmount))
          : null;
      const changedTarget = targetAmount != null && targetAmount !== Number(doc.newTargetAmount ?? NaN);
      const changedStatus = statusId !== doc.statusId;
      const update: any = { statusId, newTargetAmount: targetAmount, updatedAt: reference };
      update[iAmA ? "statusAgreedByA" : "statusAgreedByB"] = true;
      if (changedStatus || changedTarget) {
        update[iAmA ? "statusAgreedByB" : "statusAgreedByA"] = false;
      }
      const otherAgreed = !changedStatus && !changedTarget
        ? Boolean(iAmA ? doc.statusAgreedByB : doc.statusAgreedByA)
        : false;
      await db.collection(MIDSEASON_COLLECTION).updateOne({ coupleId, season }, { $set: update });
      await finish();

      if (otherAgreed) {
        if (targetAmount) {
          await db.collection(COUPLE_GOAL_COLLECTION).updateOne(
            { coupleId },
            {
              $set: {
                targetAmount,
                status: "agreed",
                agreedByA: true,
                agreedByB: true,
                agreedAtA: reference,
                agreedAtB: reference,
                updatedAt: reference,
              },
            },
          );
        }
        await notifyUser(db, spouseId, {
          type: "spark_agreed",
          title: "Mid-season status agreed",
          body: "Your status is confirmed. Choose a fix if needed, then plan a small celebration.",
          data: { sparkLesson: "lesson-5" },
        });
      } else {
        await notifyUser(db, spouseId, {
          type: "spark_pending",
          title: "Confirm your mid-season status",
          body: "Review the numbers and agree the status together.",
          data: { sparkLesson: "lesson-5" },
        });
      }
      return json({ data: { ok: true, agreed: otherAgreed } });
    }

    if (body.action === "fix") {
      const valid = new Set(config.responses.map((entry) => entry.id));
      const fixId = typeof body.fixId === "string" && valid.has(body.fixId) ? body.fixId : "";
      if (!fixId) return errorJson("Choose a fix", 400);
      const changed = fixId !== doc.fixId;
      const update: any = { fixId, updatedAt: reference };
      update[iAmA ? "fixAgreedByA" : "fixAgreedByB"] = true;
      if (changed) update[iAmA ? "fixAgreedByB" : "fixAgreedByA"] = false;
      const otherAgreed = !changed ? Boolean(iAmA ? doc.fixAgreedByB : doc.fixAgreedByA) : false;
      await db.collection(MIDSEASON_COLLECTION).updateOne({ coupleId, season }, { $set: update });
      await finish();
      if (!otherAgreed) {
        await notifyUser(db, spouseId, {
          type: "spark_pending",
          title: "Agree the mid-season fix",
          body: "Your spouse chose how to get back on track.",
          data: { sparkLesson: "lesson-5" },
        });
      }
      return json({ data: { ok: true, agreed: otherAgreed } });
    }

    if (body.action === "celebration") {
      const valid = new Set(config.celebrations.map((entry) => entry.id));
      const celebrationId =
        typeof body.celebrationId === "string" && valid.has(body.celebrationId) ? body.celebrationId : "";
      if (!celebrationId) return errorJson("Choose a celebration", 400);
      const changed = celebrationId !== doc.celebrationId;
      const update: any = { celebrationId, updatedAt: reference };
      update[iAmA ? "celebrationAgreedByA" : "celebrationAgreedByB"] = true;
      if (changed) update[iAmA ? "celebrationAgreedByB" : "celebrationAgreedByA"] = false;
      const otherAgreed = !changed ? Boolean(iAmA ? doc.celebrationAgreedByB : doc.celebrationAgreedByA) : false;
      await db.collection(MIDSEASON_COLLECTION).updateOne({ coupleId, season }, { $set: update });
      await finish();
      if (!otherAgreed) {
        await notifyUser(db, spouseId, {
          type: "spark_pending",
          title: "Agree your celebration",
          body: "Your spouse picked a small celebration for reaching the mid-season check.",
          data: { sparkLesson: "lesson-5" },
        });
      }
      return json({ data: { ok: true, agreed: otherAgreed } });
    }

    return errorJson("Unknown action", 400);
  } catch (error) {
    console.error("POST /api/couple/midseason error:", error);
    return errorJson("Internal server error", 500);
  }
}

/** Shared completion check used after each action, so the lesson closes once
 *  the final piece is agreed without requiring another round trip. */
export async function PATCH(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId } = resolved;
    const season = currentSeasonKey();
    const doc = (await db.collection(MIDSEASON_COLLECTION).findOne({ coupleId, season })) as MidSeasonDoc | null;
    if (!doc) return json({ data: { complete: false } });
    const complete = await finalize(db, coupleId, season, doc);
    return json({ data: { complete } });
  } catch (error) {
    console.error("PATCH /api/couple/midseason error:", error);
    return errorJson("Internal server error", 500);
  }
}

async function finalize(db: any, coupleId: string, season: string, doc: MidSeasonDoc) {
  const bothSubmitted = Boolean(doc.answersA && doc.answersB);
  const statusAgreed = Boolean(doc.statusAgreedByA && doc.statusAgreedByB);
  const needsFix = doc.statusId === "behind" || doc.statusId === "needs_changing";
  const fixAgreed = Boolean(doc.fixAgreedByA && doc.fixAgreedByB);
  const celebrationAgreed = Boolean(doc.celebrationAgreedByA && doc.celebrationAgreedByB);
  const complete = bothSubmitted && statusAgreed && celebrationAgreed && (!needsFix || fixAgreed);
  if (complete && !doc.agreed) {
    await db.collection(MIDSEASON_COLLECTION).updateOne(
      { coupleId, season },
      { $set: { agreed: true, agreedAt: now() } },
    );
    await markLessonCompleted(db, coupleId, "lesson-5", season);
  }
  return complete;
}
