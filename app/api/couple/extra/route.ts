import { NextRequest } from "next/server";
import {
  COUPLE_GOAL_COLLECTION,
  EXTRA_WAYS_COLLECTION,
  currentSeasonKey,
  markLessonCompleted,
  monthOf,
  now,
} from "@/lib/couple";
import { errorJson, getSparkConfig, json, requireSparkCouple, routineNumbers } from "@/lib/spark-routine";
import { notifyUser } from "@/lib/spark-notify";

/** GET  /api/couple/extra   Lesson 6: two ways, expected amounts, extra entries
 *  POST /api/couple/extra   agreeWays / start / entry
 */

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA } = resolved;
    const config = await getSparkConfig(db);
    const season = currentSeasonKey();
    const reference = now();
    const [doc, goal] = await Promise.all([
      db.collection(EXTRA_WAYS_COLLECTION).findOne({ coupleId, season }),
      db.collection(COUPLE_GOAL_COLLECTION).findOne({ coupleId }),
    ]);
    const numbers = routineNumbers(goal, reference, config.statusTolerancePct);
    const ways: any[] = doc?.ways || [];
    const entries: any[] = doc?.entries || [];
    const expectedMonthly = ways.reduce((sum, way) => sum + (Number(way.expectedAmount) || 0), 0);
    const extraTotal = entries.reduce((sum, entry) => sum + (Number(entry.amount) || 0), 0);

    return json({
      data: {
        season,
        lists: { ways: config.extraWays },
        ways: ways.map((way) => ({
          wayId: way.wayId,
          label: config.extraWays.find((entry) => entry.id === way.wayId)?.label ?? way.wayId,
          expectedAmount: way.expectedAmount,
          started: Boolean(way.started),
          startMonth: way.startMonth ?? null,
        })),
        entries: entries
          .slice()
          .sort((a, b) => Number(b.month) - Number(a.month))
          .map((entry) => ({ month: entry.month, amount: entry.amount, createdAt: entry.createdAt })),
        expectedMonthly,
        extraTotal,
        fromRegular: Math.max(0, numbers.monthlyAmount - expectedMonthly),
        agreedByMe: iAmA ? Boolean(doc?.agreedByA) : Boolean(doc?.agreedByB),
        agreedBySpouse: iAmA ? Boolean(doc?.agreedByB) : Boolean(doc?.agreedByA),
        agreed: Boolean(doc?.agreedByA && doc?.agreedByB),
        thisMonthAmount:
          entries.find((entry) => Number(entry.month) === monthOf(reference))?.amount ?? null,
        numbers,
      },
    });
  } catch (error) {
    console.error("GET /api/couple/extra error:", error);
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
    const month = monthOf(reference);
    const body = (await request.json().catch(() => ({}))) as {
      action?: "agreeWays" | "start" | "entry";
      ways?: { wayId: string; expectedAmount: number }[];
      wayId?: string;
      amount?: number;
      month?: number;
    };
    const validWays = new Set(config.extraWays.map((entry) => entry.id));

    await db.collection(EXTRA_WAYS_COLLECTION).updateOne(
      { coupleId, season },
      { $setOnInsert: { coupleId, season, ways: [], entries: [], createdAt: reference } },
      { upsert: true },
    );
    const doc = await db.collection(EXTRA_WAYS_COLLECTION).findOne({ coupleId, season });
    const finish = async () => {
      const fresh = await db.collection(EXTRA_WAYS_COLLECTION).findOne({ coupleId, season });
      const chosen: any[] = fresh?.ways || [];
      const agreed = Boolean(fresh?.agreedByA && fresh?.agreedByB);
      const started = chosen.some((way) => way.started);
      if (agreed && chosen.length >= 2 && started) {
        await markLessonCompleted(db, coupleId, "lesson-6", season);
        return true;
      }
      return false;
    };

    if (body.action === "agreeWays") {
      const input = Array.isArray(body.ways) ? body.ways : [];
      const unique = new Set<string>();
      const ways: any[] = [];
      for (const entry of input) {
        if (!validWays.has(entry.wayId) || unique.has(entry.wayId)) continue;
        const amount = Math.round(Number(entry.expectedAmount));
        if (!Number.isFinite(amount) || amount <= 0) continue;
        unique.add(entry.wayId);
        ways.push({ wayId: entry.wayId, expectedAmount: amount, started: false, startMonth: null });
      }
      if (ways.length !== 2) return errorJson("Pick 2 ways with an expected amount each", 400);

      const previous = (doc?.ways || [])
        .map((way: any) => [way.wayId, Number(way.expectedAmount)])
        .sort((a: any, b: any) => String(a[0]).localeCompare(String(b[0])));
      const snapshot = JSON.stringify(
        ways
          .map((way) => [way.wayId, way.expectedAmount])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      );
      const changed = JSON.stringify(previous) !== snapshot;
      const update: any = { ways, updatedAt: reference };
      update[iAmA ? "agreedByA" : "agreedByB"] = true;
      if (changed) update[iAmA ? "agreedByB" : "agreedByA"] = false;
      const otherAgreed = !changed ? Boolean(iAmA ? doc?.agreedByB : doc?.agreedByA) : false;
      if (otherAgreed) update.agreedAt = reference;
      await db.collection(EXTRA_WAYS_COLLECTION).updateOne({ coupleId, season }, { $set: update });
      await finish();
      await notifyUser(db, spouseId, {
        type: otherAgreed ? "spark_agreed" : "spark_pending",
        title: otherAgreed ? "Your two extra ways are agreed" : "Agree your two extra ways",
        body: "Expected extra per month, and what is left to save from regular income.",
        data: { sparkLesson: "lesson-6" },
      });
      return json({ data: { ok: true, agreed: otherAgreed } });
    }

    if (body.action === "start") {
      const wayId = typeof body.wayId === "string" && validWays.has(body.wayId) ? body.wayId : "";
      if (!wayId) return errorJson("Choose a way to start", 400);
      const ways: any[] = doc?.ways || [];
      if (!ways.some((way) => way.wayId === wayId)) return errorJson("Agree this way first", 409);
      if (!(doc?.agreedByA && doc?.agreedByB)) {
        return errorJson("Agree the two ways before starting one", 409);
      }
      const startMonth = Number(body.month) || month;
      await db.collection(EXTRA_WAYS_COLLECTION).updateOne(
        { coupleId, season, "ways.wayId": wayId },
        { $set: { "ways.$.started": true, "ways.$.startMonth": startMonth, updatedAt: reference } },
      );
      await finish();
      return json({ data: { ok: true } });
    }

    if (body.action === "entry") {
      const amount = Math.round(Number(body.amount));
      if (!Number.isFinite(amount) || amount <= 0) return errorJson("Enter an amount above zero", 400);
      const targetMonth = Number(body.month) || month;
      const entries: any[] = doc?.entries || [];
      const existing = entries.find((entry) => Number(entry.month) === targetMonth);
      if (existing) {
        await db.collection(EXTRA_WAYS_COLLECTION).updateOne(
          { coupleId, season, "entries.month": targetMonth },
          {
            $set: {
              "entries.$.amount": amount,
              "entries.$.updatedAt": reference,
              "entries.$.enteredBy": iAmA ? "A" : "B",
            },
          },
        );
      } else {
        await db.collection(EXTRA_WAYS_COLLECTION).updateOne(
          { coupleId, season },
          {
            $push: {
              entries: { month: targetMonth, amount, enteredBy: iAmA ? "A" : "B", createdAt: reference },
            },
            $set: { updatedAt: reference },
          } as any,
        );
      }
      return json({ data: { ok: true, amount } });
    }

    return errorJson("Unknown action", 400);
  } catch (error) {
    console.error("POST /api/couple/extra error:", error);
    return errorJson("Internal server error", 500);
  }
}
