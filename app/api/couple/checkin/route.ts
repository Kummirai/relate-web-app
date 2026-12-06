import { NextRequest } from "next/server";
import {
  COUPLE_GOAL_COLLECTION,
  EXTRA_WAYS_COLLECTION,
  LESSON_PROGRESS_COLLECTION,
  MENTOR_COLLECTION,
  MONEY_DATE_COLLECTION,
  MONTHLY_CHECKS_COLLECTION,
  OUR_RULES_COLLECTION,
  PAPERWORK_COLLECTION,
  SEASON_SUMMARY_COLLECTION,
  currentSeasonKey,
  monthOf,
  now,
} from "@/lib/couple";
import {
  errorJson,
  getSparkConfig,
  json,
  monthlyNeeded,
  requireSparkCouple,
  routineNumbers,
} from "@/lib/spark-routine";

/** GET  /api/couple/checkin   this month's check, lists and numbers
 *  POST /api/couple/checkin   save the 30-second check / pick a Bounce Back response
 */

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId } = resolved;
    const config = await getSparkConfig(db);
    const reference = now();
    const season = currentSeasonKey(reference);
    const month = monthOf(reference);

    const [goal, check, rulesDoc, moneyDoc, paperworkDoc, mentorDoc, extrasDoc, progressRows, summaryDoc] =
      await Promise.all([
        db.collection(COUPLE_GOAL_COLLECTION).findOne({ coupleId }),
        db.collection(MONTHLY_CHECKS_COLLECTION).findOne({ coupleId, season, month }),
        db.collection(OUR_RULES_COLLECTION).findOne({ coupleId, season }),
        db.collection(MONEY_DATE_COLLECTION).findOne({ coupleId, season }),
        db.collection(PAPERWORK_COLLECTION).findOne({ coupleId, season }),
        db.collection(MENTOR_COLLECTION).findOne({ coupleId, season }),
        db.collection(EXTRA_WAYS_COLLECTION).findOne({ coupleId, season }),
        db.collection(LESSON_PROGRESS_COLLECTION).find({ coupleId, season }).toArray(),
        db.collection(SEASON_SUMMARY_COLLECTION).findOne({ coupleId, season }),
      ]);

    const numbers = routineNumbers(goal, reference, config.statusTolerancePct);
    const completed = new Set(progressRows.filter((row: any) => row.status === "completed").map((row: any) => row.lessonId));
    const moneyHeld = (moneyDoc?.held || []).some(
      (entry: any) => Number(entry.month) === month && heldRecordIsHeld(entry),
    );
    const paperworkItems: any[] = Array.isArray(paperworkDoc?.items) ? paperworkDoc.items : [];
    const mentorHeld = Boolean(mentorDoc?.heldByA && mentorDoc?.heldByB);
    const extrasTotal = (extrasDoc?.entries || []).reduce((sum: number, entry: any) => sum + (Number(entry.amount) || 0), 0);

    let specific: { kind: string; label: string; done: boolean; value?: string | null } | null = null;
    if (month === 6 || (month > 6 && completed.has("lesson-4"))) {
      specific = { kind: "money_date", label: "Money date held this month?", done: moneyHeld };
    } else if (month === 8 || (month > 8 && completed.has("lesson-6"))) {
      const extra = (extrasDoc?.entries || []).find((entry: any) => Number(entry.month) === month);
      specific = {
        kind: "extra",
        label: "Extra amount earned or saved this month",
        done: extra != null,
        value: extra ? String(extra.amount) : null,
      };
    } else if (month === 9 || (month > 9 && completed.has("lesson-7"))) {
      const doneCount = paperworkItems.filter((item) => item.done).length;
      specific = {
        kind: "paperwork",
        label: "Paperwork items done",
        done: paperworkItems.length > 0 && doneCount === paperworkItems.length,
        value: `${doneCount} of ${paperworkItems.length}`,
      };
    } else if (month === 10 || (month > 10 && completed.has("lesson-8"))) {
      specific = { kind: "mentor", label: "Mentor conversation held?", done: mentorHeld };
    } else if (month === 11) {
      specific = {
        kind: "season_result",
        label: "Season result",
        done: Boolean(summaryDoc?.result),
        value: summaryDoc?.result ?? null,
      };
    } else if (month === 5 || (month > 5 && completed.has("lesson-3"))) {
      specific = { kind: "rules", label: "Our Rules saved", done: Boolean(rulesDoc?.agreed) };
    }

    const shortfall = Math.max(0, numbers.expectedByNow - numbers.amountSetAside);

    return json({
      data: {
        season,
        month,
        numbers,
        check: check
          ? {
              month: check.month,
              status: check.status,
              setbacks: check.setbacks || [],
              responseId: check.responseId || null,
              rulesFollowed: check.rulesFollowed || null,
              bounceBackResponseId: check.bounceBackResponseId || null,
              updatedAt: check.updatedAt,
            }
          : null,
        specific,
        extrasTotal,
        lists: {
          setbacks: config.setbacks,
          responses: filterMentorResponse(config.responses, completed.has("lesson-8")),
          rules: config.rules,
        },
        rulesAgreed: Boolean(rulesDoc?.agreed),
        suggestedMonthly: monthlyNeeded(numbers.targetAmount, numbers.amountSetAside, goal?.planEnd, reference),
        catchUpMonthly: numbers.monthlyAmount + shortfall,
        shortfall,
      },
    });
  } catch (error) {
    console.error("GET /api/couple/checkin error:", error);
    return errorJson("Internal server error", 500);
  }
}

function filterMentorResponse(responses: any[], mentorReady: boolean) {
  return mentorReady ? responses : responses.filter((entry: any) => entry.id !== "talk_mentor");
}

export async function POST(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, me } = resolved;
    const config = await getSparkConfig(db);
    const reference = now();
    const season = currentSeasonKey(reference);
    const month = monthOf(reference);
    const body = (await request.json().catch(() => ({}))) as {
      action?: "save" | "dismissBounceBack" | "bounceBack";
      setbacks?: string[];
      responseId?: string | null;
      rulesFollowed?: string | null;
      extraAmount?: number | null;
      month?: number;
    };

    const progressRows = await db
      .collection(LESSON_PROGRESS_COLLECTION)
      .find({ coupleId, season })
      .toArray();
    const mentorReady = progressRows.some(
      (row: any) => row.lessonId === "lesson-8" && row.status === "completed",
    );
    const validResponses = new Set(
      config.responses.filter((entry) => mentorReady || entry.id !== "talk_mentor").map((entry) => entry.id),
    );

    if (body.action === "bounceBack") {
      const responseId = typeof body.responseId === "string" && validResponses.has(body.responseId) ? body.responseId : "";
      if (!responseId) return errorJson("Choose a way forward", 400);
      const goal = await db.collection(COUPLE_GOAL_COLLECTION).findOne({ coupleId });
      const numbers = routineNumbers(goal, reference, config.statusTolerancePct);
      await db.collection(MONTHLY_CHECKS_COLLECTION).updateOne(
        { coupleId, season, month },
        {
          $set: {
            status: numbers.status,
            bounceBackResponseId: responseId,
            bounceBackDismissedMonth: month,
            updatedAt: reference,
          },
          $setOnInsert: { coupleId, season, month, setbacks: [], createdAt: reference },
        },
        { upsert: true },
      );
      return json({ data: { ok: true, responseId } });
    }

    if (body.action === "dismissBounceBack") {
      await db.collection(MONTHLY_CHECKS_COLLECTION).updateOne(
        { coupleId, season, month },
        { $set: { bounceBackDismissedMonth: month, updatedAt: reference }, $setOnInsert: { createdAt: reference } },
        { upsert: true },
      );
      return json({ data: { ok: true } });
    }

    const goal = await db.collection(COUPLE_GOAL_COLLECTION).findOne({ coupleId });
    if (!goal || !goal.targetAmount) return errorJson("Agree a goal before the monthly check", 409);
    const numbers = routineNumbers(goal, reference, config.statusTolerancePct);

    const allowedSetbacks = new Set(config.setbacks.map((entry) => entry.id));
    const setbacks = Array.isArray(body.setbacks)
      ? body.setbacks.filter((id) => allowedSetbacks.has(id))
      : [];
    const nothingOnly = setbacks.length === 1 && setbacks[0] === "nothing";
    const responseId = typeof body.responseId === "string" ? body.responseId : null;
    if (!nothingOnly && setbacks.length > 0) {
      if (!responseId || !validResponses.has(responseId)) {
        return errorJson("Choose how you will respond", 400);
      }
    }
    const rulesFollowed =
      body.rulesFollowed === "yes" || body.rulesFollowed === "partly" || body.rulesFollowed === "no"
        ? body.rulesFollowed
        : null;
    const extraAmount =
      body.extraAmount != null && Number.isFinite(Number(body.extraAmount)) && Number(body.extraAmount) > 0
        ? Math.round(Number(body.extraAmount))
        : null;

    const existing = await db.collection(MONTHLY_CHECKS_COLLECTION).findOne({ coupleId, season, month });
    const history = Array.isArray(existing?.editHistory) ? existing.editHistory : [];
    if (existing) {
      history.push({
        status: existing.status,
        setbacks: existing.setbacks,
        responseId: existing.responseId,
        rulesFollowed: existing.rulesFollowed,
        at: existing.updatedAt || existing.createdAt,
      });
    }

    await db.collection(MONTHLY_CHECKS_COLLECTION).updateOne(
      { coupleId, season, month },
      {
        $set: {
          status: numbers.status,
          setbacks: setbacks.length ? setbacks : nothingOnly ? ["nothing"] : [],
          responseId: nothingOnly ? null : responseId,
          rulesFollowed: nothingOnly ? null : rulesFollowed,
          completedBy: me,
          completedAt: reference,
          updatedAt: reference,
          editHistory: history.slice(-10),
          ...(extraAmount ? { "checks.extraAmount": extraAmount } : {}),
        },
        $setOnInsert: { coupleId, season, month, createdAt: reference },
      },
      { upsert: true },
    );

    if (extraAmount) {
      await db.collection(EXTRA_WAYS_COLLECTION).updateOne(
        { coupleId, season },
        {
          $set: { updatedAt: reference },
          $setOnInsert: { coupleId, season, ways: [], entries: [], createdAt: reference },
        },
        { upsert: true },
      );
      await db.collection(EXTRA_WAYS_COLLECTION).updateOne(
        { coupleId, season, "entries.month": month },
        { $set: { "entries.$.amount": extraAmount, "entries.$.updatedAt": reference } },
      );
      const after = await db.collection(EXTRA_WAYS_COLLECTION).findOne({ coupleId, season });
      const already = (after?.entries || []).some((entry: any) => Number(entry.month) === month);
      if (!already) {
        await db.collection(EXTRA_WAYS_COLLECTION).updateOne(
          { coupleId, season },
          { $push: { entries: { month, amount: extraAmount, enteredBy: me, createdAt: reference } } } as any,
        );
      }
    }

    return json({
      data: {
        ok: true,
        status: numbers.status,
        monthlyAmount: numbers.monthlyAmount,
        catchUpMonthly: numbers.monthlyAmount + Math.max(0, numbers.expectedByNow - numbers.amountSetAside),
      },
    });
  } catch (error) {
    console.error("POST /api/couple/checkin error:", error);
    return errorJson("Internal server error", 500);
  }
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function heldRecordIsHeld(entry: any): boolean {
  if (entry?.heldAt) return true;
  const first = entry?.heldAtA || entry?.heldAtB;
  if (!first) return false;
  return Date.now() - new Date(first).getTime() >= SEVEN_DAYS_MS;
}
