import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import {
  VISION_COLLECTION,
  COUPLES_COLLECTION,
  REVEAL_STATE_COLLECTION,
  REVEAL_STATUS,
  now,
  resolveUserDoc,
  markLessonCompleted,
  currentSeasonKey,
} from "@/lib/couple";
import { ensureSparkDefaults, getGuidingWords } from "@/lib/spark-content";
import { notifyUser } from "@/lib/spark-notify";

/** GET  /api/couple/vision   current vision + draft state for the couple
 *  POST /api/couple/vision   propose / agree on vision statement & guiding words
 *
 * Draft & approve flow: one spouse proposes, the other taps Agree or suggests
 * a change (edits the draft, which resets approval). Only one draft active at a time.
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

    await ensureSparkDefaults(db);

    const me = user._id.toString();
    const vision = await db.collection(VISION_COLLECTION).findOne({ coupleId: couple._id.toString() });
    const guidingWordOptions = await getGuidingWords(db);

    return new Response(
      JSON.stringify({
        data: {
          coupleId: couple._id.toString(),
          vision: vision ? {
            id: vision._id.toString(),
            statement: vision.statement || null,
            guidingWords: vision.guidingWords || [],
            agreedByA: vision.agreedByA || false,
            agreedByB: vision.agreedByB || false,
            agreedAtA: vision.agreedAtA,
            agreedAtB: vision.agreedAtB,
            createdAt: vision.createdAt,
            updatedAt: vision.updatedAt,
          } : null,
          guidingWordOptions,
          myId: me,
          iAmA: couple.spouseA === me,
          spouseId: couple.spouseA === me ? couple.spouseB : couple.spouseA,
        },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("GET /api/couple/vision error:", error);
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
      statement?: string;
      guidingWords?: string[];
      action?: "propose" | "agree" | "suggestChange";
    };
    const statement = typeof body.statement === "string" ? body.statement.trim() : "";
    const guidingWords = Array.isArray(body.guidingWords) ? body.guidingWords : [];
    const action = body.action || "propose";

    // Validate: statement up to 2 sentences (~300 chars); 3 or 4 guiding words.
    // Only edits carry content — "agree" just confirms the current draft.
    if (action !== "agree") {
      if (statement.length > 300) {
        return new Response(JSON.stringify({ error: "Vision statement too long (max 300 characters)" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (guidingWords.length < 3 || guidingWords.length > 4) {
        return new Response(JSON.stringify({ error: "Choose 3 or 4 guiding words" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    const me = user._id.toString();
    const spouseId = couple.spouseA === me ? couple.spouseB : couple.spouseA;
    const nowTs = now();

    const existing = await db.collection(VISION_COLLECTION).findOne({ coupleId: couple._id.toString() });

    if (action === "propose") {
      // One spouse proposes a draft. Resets the other's agreement.
      await db.collection(VISION_COLLECTION).updateOne(
        { coupleId: couple._id.toString() },
        {
          $set: {
            statement,
            guidingWords,
            proposedBy: me,
            proposedAt: nowTs,
            agreedByA: me === couple.spouseA ? true : false,
            agreedByB: me === couple.spouseB ? true : false,
            agreedAtA: me === couple.spouseA ? nowTs : null,
            agreedAtB: me === couple.spouseB ? nowTs : null,
            updatedAt: nowTs,
          },
          $setOnInsert: { coupleId: couple._id.toString(), createdAt: nowTs },
        },
        { upsert: true },
      );
    } else if (action === "agree") {
      if (!existing) {
        return new Response(JSON.stringify({ error: "No draft to agree to" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      const update: any = { updatedAt: nowTs };
      if (me === couple.spouseA) {
        update.agreedByA = true;
        update.agreedAtA = nowTs;
      } else {
        update.agreedByB = true;
        update.agreedAtB = nowTs;
      }
      await db.collection(VISION_COLLECTION).updateOne({ coupleId: couple._id.toString() }, { $set: update });
    } else if (action === "suggestChange") {
      if (!existing) {
        return new Response(JSON.stringify({ error: "No draft to suggest a change to" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      // Editing the draft resets approval from the other spouse.
      const update: any = {
        statement,
        guidingWords,
        proposedBy: me,
        proposedAt: nowTs,
        updatedAt: nowTs,
      };
      if (me === couple.spouseA) {
        update.agreedByA = true;
        update.agreedAtA = nowTs;
        update.agreedByB = false;
        update.agreedAtB = null;
      } else {
        update.agreedByB = true;
        update.agreedAtB = nowTs;
        update.agreedByA = false;
        update.agreedAtA = null;
      }
      await db.collection(VISION_COLLECTION).updateOne({ coupleId: couple._id.toString() }, { $set: update });
    }

    if (action === "propose" || action === "suggestChange") {
      await notifyUser(db, spouseId, {
        type: "spark_vision_pending",
        title: "Your vision needs your agreement",
        body: "Your spouse proposed a vision statement and guiding words. Review and agree.",
        data: { sparkLesson: "lesson-1" },
      });
    }

    const updated = await db.collection(VISION_COLLECTION).findOne({ coupleId: couple._id.toString() });
    const fullyAgreed = Boolean(updated?.statement && updated?.guidingWords?.length >= 3 && updated?.agreedByA && updated?.agreedByB);

    if (fullyAgreed) {
      const season = currentSeasonKey();
      const reveal = await db.collection(REVEAL_STATE_COLLECTION).findOne({
        coupleId: couple._id.toString(),
        lessonId: "lesson-1",
        season,
      });
      if (reveal?.status === REVEAL_STATUS.REVEALED) {
        await markLessonCompleted(db, couple._id.toString(), "lesson-1", season);
      }
    }

    return new Response(
      JSON.stringify({
        data: {
          ok: true,
          vision: {
            id: updated?._id.toString(),
            statement: updated?.statement || null,
            guidingWords: updated?.guidingWords || [],
            agreedByA: updated?.agreedByA || false,
            agreedByB: updated?.agreedByB || false,
            agreedAtA: updated?.agreedAtA,
            agreedAtB: updated?.agreedAtB,
            updatedAt: updated?.updatedAt,
          },
          fullyAgreed,
        },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("POST /api/couple/vision error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}