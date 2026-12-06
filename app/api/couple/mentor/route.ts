import { NextRequest } from "next/server";
import { MENTOR_COLLECTION, currentSeasonKey, markLessonCompleted, now } from "@/lib/couple";
import { errorJson, getSparkConfig, json, requireSparkCouple } from "@/lib/spark-routine";
import { notifyUser } from "@/lib/spark-notify";

/** GET  /api/couple/mentor   Lesson 8: questions, conversation, private commitment
 *  POST /api/couple/mentor   questions / hold / commit / agreeCommitment
 */

const MAX_COMMITMENT = 150;

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA } = resolved;
    const config = await getSparkConfig(db);
    const season = currentSeasonKey();
    const doc = await db.collection(MENTOR_COLLECTION).findOne({ coupleId, season });
    const myCommitment = iAmA ? doc?.commitmentA || null : doc?.commitmentB || null;
    const theirCommitment = iAmA ? doc?.commitmentB || null : doc?.commitmentA || null;
    const bothCommitted = Boolean(doc?.commitmentA && doc?.commitmentB);

    return json({
      data: {
        season,
        questions: config.mentorQuestions,
        chosenQuestions: doc?.questionIds || [],
        questionsAgreed: Boolean(doc?.questionsAgreedByA && doc?.questionsAgreedByB),
        questionsAgreedByMe: iAmA ? Boolean(doc?.questionsAgreedByA) : Boolean(doc?.questionsAgreedByB),
        heldByMe: iAmA ? Boolean(doc?.heldAtA) : Boolean(doc?.heldAtB),
        heldBySpouse: iAmA ? Boolean(doc?.heldAtB) : Boolean(doc?.heldAtA),
        held: Boolean(doc?.heldAtA && doc?.heldAtB),
        myCommitment,
        theirCommitment: bothCommitted ? theirCommitment : null,
        revealed: bothCommitted,
        sharedCommitment: doc?.sharedCommitment || null,
        sharedAgreed: Boolean(doc?.sharedAgreedByA && doc?.sharedAgreedByB),
        complete: Boolean(doc?.agreed),
      },
    });
  } catch (error) {
    console.error("GET /api/couple/mentor error:", error);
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
      action?: "questions" | "hold" | "commit" | "agreeCommitment";
      questionIds?: string[];
      text?: string;
    };

    await db.collection(MENTOR_COLLECTION).updateOne(
      { coupleId, season },
      { $setOnInsert: { coupleId, season, createdAt: reference } },
      { upsert: true },
    );
    const doc = await db.collection(MENTOR_COLLECTION).findOne({ coupleId, season });
    const finish = async () => {
      const fresh = await db.collection(MENTOR_COLLECTION).findOne({ coupleId, season });
      if (fresh?.heldAtA && fresh?.heldAtB && fresh?.sharedAgreedByA && fresh?.sharedAgreedByB && !fresh?.agreed) {
        await db.collection(MENTOR_COLLECTION).updateOne(
          { coupleId, season },
          { $set: { agreed: true, agreedAt: reference } },
        );
        await markLessonCompleted(db, coupleId, "lesson-8", season);
        return true;
      }
      return Boolean(fresh?.agreed);
    };

    if (body.action === "questions") {
      const valid = new Set(config.mentorQuestions.map((entry) => entry.id));
      const ids = Array.from(new Set((body.questionIds || []).filter((id) => valid.has(id)))).slice(0, 3);
      if (ids.length !== 3) return errorJson("Pick 3 questions", 400);
      const changed =
        JSON.stringify([...ids].sort()) !== JSON.stringify([...(doc?.questionIds || [])].sort());
      const update: any = { questionIds: ids, updatedAt: reference };
      update[iAmA ? "questionsAgreedByA" : "questionsAgreedByB"] = true;
      if (changed) update[iAmA ? "questionsAgreedByB" : "questionsAgreedByA"] = false;
      const otherAgreed = !changed ? Boolean(iAmA ? doc?.questionsAgreedByB : doc?.questionsAgreedByA) : false;
      await db.collection(MENTOR_COLLECTION).updateOne({ coupleId, season }, { $set: update });
      await notifyUser(db, spouseId, {
        type: otherAgreed ? "spark_agreed" : "spark_pending",
        title: otherAgreed ? "Your 3 questions are chosen" : "Agree your 3 mentor questions",
        body: "Come with good questions, and listen.",
        data: { sparkLesson: "lesson-8" },
      });
      return json({ data: { ok: true, agreed: otherAgreed } });
    }

    if (body.action === "hold") {
      const update: any = { updatedAt: reference };
      update[iAmA ? "heldAtA" : "heldAtB"] = reference;
      await db.collection(MENTOR_COLLECTION).updateOne({ coupleId, season }, { $set: update });
      const complete = await finish();
      await notifyUser(db, spouseId, {
        type: "spark_pending",
        title: "Mentor conversation marked held",
        body: "Write the one thing you will do differently, then compare together.",
        data: { sparkLesson: "lesson-8" },
      });
      return json({ data: { ok: true, complete } });
    }

    if (body.action === "commit") {
      const text = typeof body.text === "string" ? body.text.trim().slice(0, MAX_COMMITMENT) : "";
      if (!text) return errorJson("Write your commitment", 400);
      const update: any = { updatedAt: reference };
      update[iAmA ? "commitmentA" : "commitmentB"] = text;
      await db.collection(MENTOR_COLLECTION).updateOne({ coupleId, season }, { $set: update });
      const other = iAmA ? doc?.commitmentB : doc?.commitmentA;
      await notifyUser(db, spouseId, {
        type: other ? "spark_reveal_ready" : "spark_pending",
        title: other ? "Your spouse answered. See your results." : "Your spouse is waiting on you",
        body: "Share the one thing you will do differently.",
        data: { sparkLesson: "lesson-8" },
      });
      return json({ data: { ok: true, revealed: Boolean(other) } });
    }

    if (body.action === "agreeCommitment") {
      const text = typeof body.text === "string" ? body.text.trim().slice(0, MAX_COMMITMENT) : "";
      if (!text) return errorJson("Agree one shared commitment", 400);
      const changed = text !== (doc?.sharedCommitment || "");
      const update: any = { sharedCommitment: text, updatedAt: reference };
      update[iAmA ? "sharedAgreedByA" : "sharedAgreedByB"] = true;
      if (changed) update[iAmA ? "sharedAgreedByB" : "sharedAgreedByA"] = false;
      const otherAgreed = !changed ? Boolean(iAmA ? doc?.sharedAgreedByB : doc?.sharedAgreedByA) : false;
      await db.collection(MENTOR_COLLECTION).updateOne({ coupleId, season }, { $set: update });
      const complete = await finish();
      if (!otherAgreed) {
        await notifyUser(db, spouseId, {
          type: "spark_pending",
          title: "Agree your shared commitment",
          body: "Review the one thing you will both do differently.",
          data: { sparkLesson: "lesson-8" },
        });
      }
      return json({ data: { ok: true, agreed: otherAgreed, complete } });
    }

    return errorJson("Unknown action", 400);
  } catch (error) {
    console.error("POST /api/couple/mentor error:", error);
    return errorJson("Internal server error", 500);
  }
}
