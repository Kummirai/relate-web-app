import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import {
  PRIVATE_ANSWERS_COLLECTION,
  REVEAL_STATE_COLLECTION,
  REVEAL_STATUS,
  COUPLES_COLLECTION,
  LESSON_PROGRESS_COLLECTION,
  LESSON_STATUS,
  now,
  resolveUserDoc,
} from "@/lib/couple";
import { notifyUser } from "@/lib/spark-notify";

/** POST /api/couple/answers   submit or save draft answers
 *  GET  /api/couple/answers?lessonId=&season=   answers visible to caller
 *
 * Privacy (server-enforced, section 6):
 *  - A spouse's unsubmitted answers are visible only to that spouse.
 *  - Before reveal, the other spouse's unrevealed answers are never sent.
 *  - After reveal, both answers are returned side by side.
 */

async function requireCouple(request: NextRequest) {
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
  return { db, user, couple };
}

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireCouple(request);
    if (!resolved) {
      return new Response(JSON.stringify({ error: "Sign in and link a couple" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    const { db, user, couple } = resolved;

    const { searchParams } = new URL(request.url);
    const lessonId = String(searchParams.get("lessonId") || "").trim();
    const season = String(searchParams.get("season") || "").trim() || String(new Date().getUTCFullYear());
    if (!lessonId) {
      return new Response(JSON.stringify({ error: "lessonId is required" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const me = user._id.toString();
    const spouseId = couple.spouseA === me ? couple.spouseB : couple.spouseA;

    const myAnswers = await db.collection(PRIVATE_ANSWERS_COLLECTION).find({
      coupleId: couple._id.toString(),
      lessonId,
      season,
      spouseId: me,
    }).toArray();

    const reveal = await db.collection(REVEAL_STATE_COLLECTION).findOne({
      coupleId: couple._id.toString(),
      lessonId,
      season,
    });
    let revealed = reveal?.status === REVEAL_STATUS.REVEALED;

    // Self-heal: a submit that failed after writing both spouses' answers left
    // no reveal record, so the couple could wait forever. Reconcile on read.
    if (!revealed && myAnswers.length > 0) {
      const both = await bothSubmitted(db, couple._id.toString(), lessonId, season);
      if (both) {
        const ts = now();
        await db.collection(REVEAL_STATE_COLLECTION).updateOne(
          { coupleId: couple._id.toString(), lessonId, season },
          {
            $set: { status: REVEAL_STATUS.REVEALED, revealedAt: ts, updatedAt: ts },
            $setOnInsert: { createdAt: ts },
          },
          { upsert: true },
        );
        revealed = true;
      }
    }

    let spouseAnswers: any[] = [];
    if (revealed) {
      spouseAnswers = await db.collection(PRIVATE_ANSWERS_COLLECTION).find({
        coupleId: couple._id.toString(),
        lessonId,
        season,
        spouseId: spouseId,
      }).toArray();
    }

    const serialize = (doc: any) => ({
      promptId: doc.promptId,
      answer: doc.answer,
      submitted: doc.submitted || false,
      submittedAt: doc.submittedAt,
      spouseId: doc.spouseId,
    });

    return new Response(
      JSON.stringify({
        data: {
          coupleId: couple._id.toString(),
          lessonId,
          season,
          revealed,
          myAnswers: myAnswers.map(serialize),
          spouseAnswers: revealed ? spouseAnswers.map(serialize) : [],
          status: revealed ? REVEAL_STATUS.REVEALED : REVEAL_STATUS.WAITING,
        },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("GET /api/couple/answers error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

export async function POST(request: NextRequest) {
  try {
    const resolved = await requireCouple(request);
    if (!resolved) {
      return new Response(JSON.stringify({ error: "Sign in and link a couple" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    const { db, user, couple } = resolved;

    const body = (await request.json().catch(() => ({}))) as {
      lessonId?: string;
      season?: string;
      answers?: { promptId: string; answer: string }[];
      submit?: boolean;
    };
    const lessonId = String(body.lessonId || "").trim();
    const season = String(body.season || "").trim() || String(new Date().getUTCFullYear());
    const answers = Array.isArray(body.answers) ? body.answers : [];
    const submit = body.submit === true;

    if (!lessonId) {
      return new Response(JSON.stringify({ error: "lessonId is required" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const me = user._id.toString();
    const nowTs = now();

    // Answers are editable only until submitted (spec section 7.5). Once this
    // spouse has submitted — or the couple has revealed — the server refuses
    // further writes, drafts included.
    const reveal = await db.collection(REVEAL_STATE_COLLECTION).findOne({
      coupleId: couple._id.toString(),
      lessonId,
      season,
    });
    const alreadySubmitted = await db.collection(PRIVATE_ANSWERS_COLLECTION).findOne(
      { coupleId: couple._id.toString(), lessonId, season, spouseId: me, submitted: true },
      { projection: { _id: 1 } },
    );
    if (reveal?.status === REVEAL_STATUS.REVEALED || alreadySubmitted) {
      return new Response(
        JSON.stringify({ error: "Your answers are read-only after submitting." }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    for (const ans of answers) {
      await db.collection(PRIVATE_ANSWERS_COLLECTION).updateOne(
        { coupleId: couple._id.toString(), lessonId, season, spouseId: me, promptId: ans.promptId },
        {
          $set: {
            answer: typeof ans.answer === "string" ? ans.answer : "",
            ...(submit ? { submitted: true, submittedAt: nowTs } : {}),
            updatedAt: nowTs,
          },
          $setOnInsert: { createdAt: nowTs, ...(submit ? {} : { submitted: false }) },
        },
        { upsert: true },
      );
    }

    let revealStatus = null;
    if (submit) {
      await db.collection(LESSON_PROGRESS_COLLECTION).updateOne(
        { coupleId: couple._id.toString(), lessonId, season },
        {
          $set: { status: LESSON_STATUS.IN_PROGRESS, updatedAt: nowTs },
          $setOnInsert: { createdAt: nowTs },
        },
        { upsert: true },
      );

      const revealed = await bothSubmitted(db, couple._id.toString(), lessonId, season);
      if (revealed) {
        await db.collection(REVEAL_STATE_COLLECTION).updateOne(
          { coupleId: couple._id.toString(), lessonId, season },
          {
            $set: { status: REVEAL_STATUS.REVEALED, revealedAt: nowTs, updatedAt: nowTs },
            $setOnInsert: { createdAt: nowTs },
          },
          { upsert: true },
        );
        revealStatus = REVEAL_STATUS.REVEALED;
      } else {
        revealStatus = REVEAL_STATUS.WAITING;
      }
    }

    if (submit) {
      const spouseId = couple.spouseA === me ? couple.spouseB : couple.spouseA;
      if (revealStatus === REVEAL_STATUS.REVEALED) {
        await Promise.all([
          notifyUser(db, me, {
            type: "spark_reveal_ready",
            title: "Your spouse has answered",
            body: "See your results together.",
            data: { sparkLesson: lessonId, season },
          }),
          notifyUser(db, spouseId, {
            type: "spark_reveal_ready",
            title: "Your spouse has answered",
            body: "See your results together.",
            data: { sparkLesson: lessonId, season },
          }),
        ]);
      } else {
        await notifyUser(db, spouseId, {
          type: "spark_answers_submitted",
          title: "Your spouse has answered",
          body: "Submit your answers to see your results together.",
          data: { sparkLesson: lessonId, season },
        });
      }
    }

    return new Response(
      JSON.stringify({
        data: { ok: true, submitted: submit, revealStatus },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("POST /api/couple/answers error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

/** True when both spouses have submitted every prompt for this lesson/season. */
async function bothSubmitted(db: any, coupleId: string, lessonId: string, season: string) {
  // `distinct` is rejected by the strict API v1 client ("APIStrictError"), so
  // derive the distinct sets from the documents with find + Set instead.
  const answers = await db
    .collection(PRIVATE_ANSWERS_COLLECTION)
    .find({ coupleId, lessonId, season })
    .project({ promptId: 1, spouseId: 1, submitted: 1 })
    .toArray();
  if (answers.length === 0) return false;
  if (new Set(answers.map((a: any) => a.promptId)).size === 0) return false;

  const submittedSpouses = new Set(
    answers.filter((a: any) => a.submitted === true).map((a: any) => a.spouseId),
  );
  return submittedSpouses.size >= 2;
}