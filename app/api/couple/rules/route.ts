import { NextRequest } from "next/server";
import {
  OUR_RULES_COLLECTION,
  currentSeasonKey,
  markLessonCompleted,
  now,
} from "@/lib/couple";
import { errorJson, getSparkConfig, json, requireSparkCouple } from "@/lib/spark-routine";
import { notifyUser } from "@/lib/spark-notify";

/** GET  /api/couple/rules   Lesson 3: pick 3 threats, reveal, agree rules
 *  POST /api/couple/rules   submitPicks / agree
 */

/** Treat 0/empty/invalid as "no amount" so a stored 0 cannot diverge from a
 *  client sending null and make an unchanged agreement look changed. */
const amountOf = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA } = resolved;
    const config = await getSparkConfig(db);
    const season = currentSeasonKey();
    const doc = await db.collection(OUR_RULES_COLLECTION).findOne({ coupleId, season });

    const picksA = doc?.picksA || [];
    const picksB = doc?.picksB || [];
    const bothSubmitted = picksA.length > 0 && picksB.length > 0;
    const hasProposal = Boolean(doc?.agreedByA || doc?.agreedByB);
    const mine = iAmA ? picksA : picksB;
    const theirs = iAmA ? picksB : picksA;

    return json({
      data: {
        season,
        lists: { threats: config.threats, rules: config.rules },
        myPicks: mine,
        theirPicks: bothSubmitted ? theirs : null,
        revealed: bothSubmitted,
        agreed: Boolean(doc?.agreed),
        agreedThreats: doc?.agreed ? doc.threats || [] : [],
        proposedThreats: hasProposal ? doc.threats || [] : [],
        proposedByMe: iAmA ? Boolean(doc?.agreedByA) : Boolean(doc?.agreedByB),
        proposedBySpouse: iAmA ? Boolean(doc?.agreedByB) : Boolean(doc?.agreedByA),
        agreedByMe: iAmA ? Boolean(doc?.agreedByA) : Boolean(doc?.agreedByB),
        agreedBySpouse: iAmA ? Boolean(doc?.agreedByB) : Boolean(doc?.agreedByA),
      },
    });
  } catch (error) {
    console.error("GET /api/couple/rules error:", error);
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
      action?: "submitPicks" | "agree";
      picks?: string[];
      threats?: { threatId: string; ruleId: string; amount?: number | null }[];
    };
    const validThreats = new Set(config.threats.map((entry) => entry.id));
    const validRules = new Set(config.rules.map((entry) => entry.id));

    if (body.action === "submitPicks") {
      const picks = Array.isArray(body.picks) ? body.picks.filter((id) => validThreats.has(id)) : [];
      const unique = Array.from(new Set(picks)).slice(0, 3);
      if (unique.length !== 3) return errorJson("Pick exactly 3 threats", 400);
      const existing = await db.collection(OUR_RULES_COLLECTION).findOne({ coupleId, season });
      const field = iAmA ? "picksA" : "picksB";
      const other = iAmA ? existing?.picksB || [] : existing?.picksA || [];
      await db.collection(OUR_RULES_COLLECTION).updateOne(
        { coupleId, season },
        {
          $set: { [field]: unique, updatedAt: reference },
          $setOnInsert: { coupleId, season, agreed: false, createdAt: reference },
        },
        { upsert: true },
      );
      const revealed = other.length > 0;
      if (revealed) {
        await notifyUser(db, spouseId, {
          type: "spark_reveal_ready",
          title: "Your spouse answered. See your results.",
          body: "Compare your top threats and agree your rules together.",
          data: { sparkLesson: "lesson-3" },
        });
      } else {
        await notifyUser(db, spouseId, {
          type: "spark_pending",
          title: "Your spouse is waiting on you",
          body: "Pick the 3 things most likely to get in the way of your goal.",
          data: { sparkLesson: "lesson-3" },
        });
      }
      return json({ data: { ok: true, revealed } });
    }

    if (body.action === "agree") {
      const threats = Array.isArray(body.threats) ? body.threats : [];
      if (threats.length !== 3) return errorJson("Agree exactly 3 threats", 400);
      const chosen = new Set<string>();
      for (const entry of threats) {
        if (!validThreats.has(entry.threatId) || !validRules.has(entry.ruleId)) {
          return errorJson("Unknown threat or rule", 400);
        }
        if (chosen.has(entry.threatId)) return errorJson("Each threat can only appear once", 400);
        chosen.add(entry.threatId);
      }
      const existing = await db.collection(OUR_RULES_COLLECTION).findOne({ coupleId, season });
      if (existing?.agreed) return json({ data: { ok: true, agreed: true } });
      if (!existing?.picksA?.length || !existing?.picksB?.length) {
        return errorJson("Both of you need to pick your 3 threats first", 409);
      }

      const myField = iAmA ? "agreedByA" : "agreedByB";
      const otherField = iAmA ? "agreedByB" : "agreedByA";
      const snapshot = JSON.stringify(
        threats.map((entry) => [entry.threatId, entry.ruleId, amountOf(entry.amount)]).sort(),
      );
      const previousSnapshot = JSON.stringify(
        (existing?.threats || [])
          .map((entry: any) => [entry.threatId, entry.ruleId, amountOf(entry.amount)])
          .sort(),
      );
      const changed = previousSnapshot !== snapshot;

      const update: any = {
        threats: threats.map((entry) => ({
          threatId: entry.threatId,
          ruleId: entry.ruleId,
          amount: amountOf(entry.amount),
        })),
        [myField]: true,
        updatedAt: reference,
      };
      if (changed) update[otherField] = false;
      const agreedByOther = changed ? false : Boolean(existing?.[otherField]);
      if (agreedByOther) {
        update.agreed = true;
        update.agreedAt = reference;
      }

      await db.collection(OUR_RULES_COLLECTION).updateOne(
        { coupleId, season },
        { $set: update, $setOnInsert: { coupleId, season, createdAt: reference } },
        { upsert: true },
      );

      if (agreedByOther) {
        await markLessonCompleted(db, coupleId, "lesson-3", season);
        await notifyUser(db, spouseId, {
          type: "spark_agreed",
          title: "Our Rules are saved",
          body: "You agreed 3 threats and a rule for each. They now show in your monthly check.",
          data: { sparkLesson: "lesson-3" },
        });
      } else {
        await notifyUser(db, spouseId, {
          type: "spark_pending",
          title: "Our Rules need your agreement",
          body: "Review the 3 threats and rules your spouse suggested.",
          data: { sparkLesson: "lesson-3" },
        });
      }
      return json({ data: { ok: true, agreed: agreedByOther } });
    }

    return errorJson("Unknown action", 400);
  } catch (error) {
    console.error("POST /api/couple/rules error:", error);
    return errorJson("Internal server error", 500);
  }
}
