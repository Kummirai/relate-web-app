import { NextRequest } from "next/server";
import {
  COUPLE_GOAL_COLLECTION,
  EXTRA_WAYS_COLLECTION,
  MIDSEASON_COLLECTION,
  MENTOR_COLLECTION,
  OUR_RULES_COLLECTION,
  PAPERWORK_COLLECTION,
  SEASON_SUMMARY_COLLECTION,
  currentSeasonKey,
  markLessonCompleted,
  now,
} from "@/lib/couple";
import { errorJson, getSparkConfig, json, requireSparkCouple, routineNumbers } from "@/lib/spark-routine";
import { notifyUser } from "@/lib/spark-notify";

/** GET  /api/couple/seasonsummary   Lesson 9: results, private reflections, next step
 *  POST /api/couple/seasonsummary   confirmAmount / submit / nextStep
 */

const MAX_NOTE = 150;

function resultFor(saved: number, target: number, partlyPct: number) {
  if (target <= 0) return "not_achieved" as const;
  if (saved >= target) return "achieved" as const;
  if (saved >= (target * partlyPct) / 100) return "partly" as const;
  return "not_achieved" as const;
}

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
      db.collection(SEASON_SUMMARY_COLLECTION).findOne({ coupleId, season }),
    ]);
    const numbers = routineNumbers(goal, reference, config.statusTolerancePct);
    const finalAmount = doc?.finalAmount != null ? Number(doc.finalAmount) : numbers.amountSetAside;
    const result = resultFor(finalAmount, numbers.seasonTarget, config.partlyThresholdPct);
    const mine = iAmA ? doc?.answersA : doc?.answersB;
    const theirs = iAmA ? doc?.answersB : doc?.answersA;
    const bothSubmitted = Boolean(doc?.answersA && doc?.answersB);

    return json({
      data: {
        season,
        numbers,
        finalAmount,
        result,
        partlyThresholdPct: config.partlyThresholdPct,
        amountConfirmed: Boolean(doc?.amountAgreedByA && doc?.amountAgreedByB),
        amountConfirmedByMe: iAmA ? Boolean(doc?.amountAgreedByA) : Boolean(doc?.amountAgreedByB),
        lists: {
          proud: config.reflections.proud,
          setbacks: config.setbacks,
          lessons: config.reflections.lessons,
          nextSteps: config.reflections.nextSeasonSteps,
        },
        myAnswers: mine || null,
        theirAnswers: bothSubmitted ? theirs || null : null,
        revealed: bothSubmitted,
        nextStepId: doc?.nextStepId || null,
        nextStepAgreed: Boolean(doc?.nextStepAgreedByA && doc?.nextStepAgreedByB),
        nextStepAgreedByMe: iAmA ? Boolean(doc?.nextStepAgreedByA) : Boolean(doc?.nextStepAgreedByB),
        complete: Boolean(doc?.agreed),
      },
    });
  } catch (error) {
    console.error("GET /api/couple/seasonsummary error:", error);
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
      action?: "confirmAmount" | "submit" | "nextStep";
      finalAmount?: number;
      proud?: string;
      setback?: string;
      lesson?: string;
      note?: string;
      nextStepId?: string;
    };

    await db.collection(SEASON_SUMMARY_COLLECTION).updateOne(
      { coupleId, season },
      { $setOnInsert: { coupleId, season, createdAt: reference } },
      { upsert: true },
    );
    const doc = await db.collection(SEASON_SUMMARY_COLLECTION).findOne({ coupleId, season });
    const finish = async () => {
      const fresh = await db.collection(SEASON_SUMMARY_COLLECTION).findOne({ coupleId, season });
      const complete =
        Boolean(fresh?.amountAgreedByA && fresh?.amountAgreedByB) &&
        Boolean(fresh?.answersA && fresh?.answersB) &&
        Boolean(fresh?.nextStepAgreedByA && fresh?.nextStepAgreedByB);
      if (complete && !fresh?.agreed) {
        const [goal, rules, midseason, extras, paperwork, mentor] = await Promise.all([
          db.collection(COUPLE_GOAL_COLLECTION).findOne({ coupleId }),
          db.collection(OUR_RULES_COLLECTION).findOne({ coupleId, season }),
          db.collection(MIDSEASON_COLLECTION).findOne({ coupleId, season }),
          db.collection(EXTRA_WAYS_COLLECTION).findOne({ coupleId, season }),
          db.collection(PAPERWORK_COLLECTION).findOne({ coupleId, season }),
          db.collection(MENTOR_COLLECTION).findOne({ coupleId, season }),
        ]);
        const numbers = routineNumbers(goal, reference, config.statusTolerancePct);
        const result = resultFor(Number(fresh.finalAmount) || 0, numbers.seasonTarget, config.partlyThresholdPct);
        await db.collection(SEASON_SUMMARY_COLLECTION).updateOne(
          { coupleId, season },
          {
            $set: {
              agreed: true,
              agreedAt: reference,
              result,
              seasonTarget: numbers.seasonTarget,
              links: {
                rulesId: rules ? String(rules._id) : null,
                midseasonId: midseason ? String(midseason._id) : null,
                extrasId: extras ? String(extras._id) : null,
                paperworkId: paperwork ? String(paperwork._id) : null,
                mentorId: mentor ? String(mentor._id) : null,
              },
            },
          },
        );
        await markLessonCompleted(db, coupleId, "lesson-9", season);
      }
      return complete;
    };

    if (body.action === "confirmAmount") {
      const finalAmount = Math.round(Number(body.finalAmount));
      if (!Number.isFinite(finalAmount) || finalAmount < 0) return errorJson("Enter the final amount", 400);
      const changed = finalAmount !== Number(doc?.finalAmount ?? NaN);
      const update: any = { finalAmount, updatedAt: reference };
      update[iAmA ? "amountAgreedByA" : "amountAgreedByB"] = true;
      if (changed) update[iAmA ? "amountAgreedByB" : "amountAgreedByA"] = false;
      const otherAgreed = !changed ? Boolean(iAmA ? doc?.amountAgreedByB : doc?.amountAgreedByA) : false;
      await db.collection(SEASON_SUMMARY_COLLECTION).updateOne({ coupleId, season }, { $set: update });
      await finish();
      await notifyUser(db, spouseId, {
        type: otherAgreed ? "spark_agreed" : "spark_pending",
        title: otherAgreed ? "Final amount confirmed" : "Confirm your season result",
        body: "Check the final amount saved this season.",
        data: { sparkLesson: "lesson-9" },
      });
      return json({ data: { ok: true, agreed: otherAgreed } });
    }

    if (body.action === "submit") {
      const validProud = new Set(config.reflections.proud.map((entry) => entry.id));
      const validSetbacks = new Set(config.setbacks.map((entry) => entry.id));
      const validLessons = new Set(config.reflections.lessons.map((entry) => entry.id));
      const proud = typeof body.proud === "string" && validProud.has(body.proud) ? body.proud : "";
      const setback = typeof body.setback === "string" && validSetbacks.has(body.setback) ? body.setback : "";
      const lesson = typeof body.lesson === "string" && validLessons.has(body.lesson) ? body.lesson : "";
      const note = typeof body.note === "string" ? body.note.trim().slice(0, MAX_NOTE) : "";
      if (!proud || !setback || !lesson) return errorJson("Answer all three reflections", 400);
      const field = iAmA ? "answersA" : "answersB";
      await db.collection(SEASON_SUMMARY_COLLECTION).updateOne(
        { coupleId, season },
        { $set: { [field]: { proud, setback, lesson, note }, updatedAt: reference } },
      );
      await finish();
      const other = iAmA ? doc?.answersB : doc?.answersA;
      await notifyUser(db, spouseId, {
        type: other ? "spark_reveal_ready" : "spark_pending",
        title: other ? "Your spouse answered. See your results." : "Your spouse is waiting on you",
        body: "Share your proudest moment, biggest setback and biggest lesson.",
        data: { sparkLesson: "lesson-9" },
      });
      return json({ data: { ok: true, revealed: Boolean(other) } });
    }

    if (body.action === "nextStep") {
      const valid = new Set(config.reflections.nextSeasonSteps.map((entry) => entry.id));
      const nextStepId = typeof body.nextStepId === "string" && valid.has(body.nextStepId) ? body.nextStepId : "";
      if (!nextStepId) return errorJson("Choose your first step for next season", 400);
      const changed = nextStepId !== doc?.nextStepId;
      const update: any = { nextStepId, updatedAt: reference };
      update[iAmA ? "nextStepAgreedByA" : "nextStepAgreedByB"] = true;
      if (changed) update[iAmA ? "nextStepAgreedByB" : "nextStepAgreedByA"] = false;
      const otherAgreed = !changed ? Boolean(iAmA ? doc?.nextStepAgreedByB : doc?.nextStepAgreedByA) : false;
      await db.collection(SEASON_SUMMARY_COLLECTION).updateOne({ coupleId, season }, { $set: update });
      const complete = await finish();
      if (!otherAgreed) {
        await notifyUser(db, spouseId, {
          type: "spark_pending",
          title: "Agree next season's first step",
          body: "Your spouse picked a first step for next season.",
          data: { sparkLesson: "lesson-9" },
        });
      }
      return json({ data: { ok: true, agreed: otherAgreed, complete } });
    }

    return errorJson("Unknown action", 400);
  } catch (error) {
    console.error("POST /api/couple/seasonsummary error:", error);
    return errorJson("Internal server error", 500);
  }
}
