import { NextRequest } from "next/server";
import {
  COMMUNICATION_CARD,
  COMMUNICATION_SKILL,
  LESSON_STATE_COLLECTION,
  SKILL_ARTIFACTS_COLLECTION,
  buildCardSections,
  cardAgreed,
  ensureCommunicationDefaults,
  evaluateCompletion,
  getCommunicationConfig,
  getLesson,
  optionLabel,
  syncCardFromAnswers,
  type CommCardDoc,
  type CommConfig,
  type LessonStateDoc,
} from "@/lib/communication";
import { LESSON_PROGRESS_COLLECTION, currentSeasonKey, now, resolveUserDoc, userDisplayName } from "@/lib/couple";
import { notifyUser } from "@/lib/spark-notify";
import { errorJson, json, requireSparkCouple } from "@/lib/spark-routine";

/** GET  /api/couple/communication/card   the shared card, perspective-resolved
 *  POST /api/couple/communication/card   choosePlease / acknowledge / chooseBestTime / agreeBestTime
 */

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA, spouseId } = resolved;

    await ensureCommunicationDefaults(db);
    const config = await getCommunicationConfig(db);
    const season = currentSeasonKey();
    const card = await syncCardFromAnswers(db, coupleId, season);
    const [spouseDoc, states] = await Promise.all([
      resolveUserDoc(db, spouseId),
      db
        .collection(LESSON_STATE_COLLECTION)
        .find({ coupleId, skill: COMMUNICATION_SKILL, season })
        .toArray() as unknown as Promise<LessonStateDoc[]>,
    ]);

    return json({
      data: buildCardView(
        card,
        config,
        iAmA,
        spouseDoc ? userDisplayName(spouseDoc) : "Spouse",
        states,
      ),
    });
  } catch (error) {
    console.error("GET /api/couple/communication/card error:", error);
    return errorJson("Internal server error", 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA, spouseId } = resolved;

    await ensureCommunicationDefaults(db);
    const config = await getCommunicationConfig(db);
    const season = currentSeasonKey();
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      statementId?: string;
      timeId?: string;
    };
    const mySide = iAmA ? "A" : "B";

    const existing = (await db
      .collection(SKILL_ARTIFACTS_COLLECTION)
      .findOne({ coupleId, artifactId: COMMUNICATION_CARD })) as CommCardDoc | null;
    const next: any = {
      coupleId,
      artifactId: COMMUNICATION_CARD,
      skill: COMMUNICATION_SKILL,
      season,
      version: existing?.version || 1,
      history: existing?.history || [],
      ...(existing || {}),
    };
    delete next._id;
    // $setOnInsert owns createdAt; setting it again in $set is a path conflict.
    delete next.createdAt;
    let notify: { title: string; body: string } | null = null;

    switch (body.action) {
      case "choosePlease": {
        const valid = new Set((config.lists.pleaseStatements || []).map((entry) => entry.id));
        if (!body.statementId || !valid.has(body.statementId)) return errorJson("Choose a request", 400);
        if (mySide === "A") {
          next.pleaseA = body.statementId;
          next.ackByB = false;
        } else {
          next.pleaseB = body.statementId;
          next.ackByA = false;
        }
        notify = {
          title: "Your spouse saved a request on your card",
          body: "Open your Communication Card to see it.",
        };
        break;
      }
      case "acknowledge": {
        const theirPlease = mySide === "A" ? next.pleaseB : next.pleaseA;
        if (!theirPlease) return errorJson("Nothing to acknowledge yet", 400);
        if (mySide === "A") next.ackByA = true;
        else next.ackByB = true;
        notify = {
          title: "Your spouse acknowledged your request",
          body: "They have seen what you asked for.",
        };
        break;
      }
      case "chooseBestTime": {
        const valid = new Set((config.lists.bestTimes || []).map((entry) => entry.id));
        if (!body.timeId || !valid.has(body.timeId)) return errorJson("Choose a time", 400);
        const changed = next.bestTimeId !== body.timeId;
        next.bestTimeId = body.timeId;
        if (changed) {
          next.bestTimeAgreedByA = false;
          next.bestTimeAgreedByB = false;
        }
        if (mySide === "A") next.bestTimeAgreedByA = true;
        else next.bestTimeAgreedByB = true;
        notify = {
          title: "Your spouse picked a best time to talk",
          body: "Open your card to agree the time.",
        };
        break;
      }
      case "agreeBestTime": {
        if (!next.bestTimeId) return errorJson("Pick a time first", 400);
        if (mySide === "A") next.bestTimeAgreedByA = true;
        else next.bestTimeAgreedByB = true;
        break;
      }
      default:
        return errorJson("Unknown action", 400);
    }

    const wasAgreed = cardAgreed(existing);
    next.agreed = cardAgreed(next);
    const newlyAgreed = Boolean(next.agreed && !wasAgreed);
    if (newlyAgreed) {
      next.version = (existing?.version || 1) + 1;
      next.history = [
        ...(existing?.history || []).slice(-19),
        {
          version: next.version,
          agreedAt: now(),
          pleaseA: next.pleaseA ?? null,
          pleaseB: next.pleaseB ?? null,
          bestTimeId: next.bestTimeId ?? null,
        },
      ];
      notify = {
        title: "Your Communication Card is complete",
        body: "You both agreed what you need and when to talk.",
      };
    }
    delete next._id;
    next.createdAt = existing?.createdAt || now();
    next.updatedAt = now();

    // replaceOne keeps _id and avoids $set/$setOnInsert path conflicts entirely.
    await db
      .collection(SKILL_ARTIFACTS_COLLECTION)
      .replaceOne({ coupleId, artifactId: COMMUNICATION_CARD }, next, { upsert: true });

    if (newlyAgreed) {
      const lesson = getLesson(config, "comm-1");
      if (lesson) {
        const wasComplete = Boolean(
          await db
            .collection(LESSON_PROGRESS_COLLECTION)
            .findOne({ coupleId, lessonId: lesson.id, season, status: "completed" }),
        );
        const complete = await evaluateCompletion(db, coupleId, season, lesson);
        if (complete && !wasComplete) {
          await notifyUser(db, spouseId, {
            type: "spark_communication",
            title: `${lesson.title} complete`,
            body: "You and your spouse finished this month's lesson.",
            data: { route: `/spark/communication/lesson/${lesson.id}` },
          });
        }
      }
    }
    if (notify) {
      await notifyUser(db, spouseId, {
        type: "spark_communication",
        ...notify,
        data: { route: "/spark/communication/card" },
      });
    }

    const fresh = await db
      .collection(SKILL_ARTIFACTS_COLLECTION)
      .findOne({ coupleId, artifactId: COMMUNICATION_CARD });
    const [spouseDoc, states] = await Promise.all([
      resolveUserDoc(db, spouseId),
      db
        .collection(LESSON_STATE_COLLECTION)
        .find({ coupleId, skill: COMMUNICATION_SKILL, season })
        .toArray() as unknown as Promise<LessonStateDoc[]>,
    ]);
    return json({
      data: buildCardView(
        fresh,
        config,
        iAmA,
        spouseDoc ? userDisplayName(spouseDoc) : "Spouse",
        states,
      ),
    });
  } catch (error) {
    console.error("POST /api/couple/communication/card error:", error);
    return errorJson("Internal server error", 500);
  }
}

function buildCardView(
  card: CommCardDoc | null,
  config: CommConfig,
  iAmA: boolean,
  spouseName: string,
  states: LessonStateDoc[] = [],
) {
  const lists = config.lists;
  const please = lists.pleaseStatements || [];
  const bestTimes = lists.bestTimes || [];
  const heard = lists.heardWhen || [];
  const sideOf = (side: "A" | "B") => ({
    pleaseId: (side === "A" ? card?.pleaseA : card?.pleaseB) ?? null,
    pleaseLabel: optionLabel(please, side === "A" ? card?.pleaseA : card?.pleaseB),
    acknowledged: Boolean(side === "A" ? card?.ackByA : card?.ackByB),
    bestTimeAgreed: Boolean(side === "A" ? card?.bestTimeAgreedByA : card?.bestTimeAgreedByB),
    heardWhen: (side === "A" ? card?.heardWhenA : card?.heardWhenB)?.map(
      (id) => optionLabel(heard, id) || id,
    ) ?? [],
    profile: resolveProfile(side === "A" ? card?.profileA : card?.profileB, config),
  });

  return {
    agreed: cardAgreed(card),
    version: card?.version || 1,
    spouseName,
    options: { please: please, bestTimes },
    mine: sideOf(iAmA ? "A" : "B"),
    theirs: sideOf(iAmA ? "B" : "A"),
    bestTime: {
      id: card?.bestTimeId ?? null,
      label: optionLabel(bestTimes, card?.bestTimeId),
      agreedByMe: Boolean(iAmA ? card?.bestTimeAgreedByA : card?.bestTimeAgreedByB),
      agreedBySpouse: Boolean(iAmA ? card?.bestTimeAgreedByB : card?.bestTimeAgreedByA),
    },
    sections: buildCardSections(config, states, iAmA),
  };
}

function resolveProfile(data: Record<string, string[]> | undefined, config: CommConfig) {
  if (!data) return [] as { question: string; answers: string[] }[];
  const lesson = getLesson(config, "comm-1");
  const step = lesson?.steps?.find((entry) => entry.kind === "privateChoice");
  if (!step || step.kind !== "privateChoice") return [];
  return step.questions.map((question) => ({
    question: question.text,
    answers: (data[question.id] || [])
      .map((id) =>
        question.kind === "rating"
          ? String(id)
          : optionLabel(config.lists[question.listId || ""], id),
      )
      .filter((label): label is string => Boolean(label)),
  }));
}
