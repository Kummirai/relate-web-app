import { NextRequest } from "next/server";
import {
  SKILL_ARTIFACTS_COLLECTION,
  evaluateCompletion,
  getLesson,
  optionLabel,
  type CommConfig,
  type CommOption,
} from "@/lib/communication";
import {
  INTIMACY_CARD,
  INTIMACY_RUNTIME,
  INTIMACY_SKILL,
  ensureIntimacyDefaults,
  getIntimacyConfig,
  intimacyCardAgreed,
  syncIntimacyCardFromAnswers,
  type IntimacyCardDoc,
} from "@/lib/intimacy";
import {
  LESSON_PROGRESS_COLLECTION,
  currentSeasonKey,
  now,
  resolveUserDoc,
  userDisplayName,
} from "@/lib/couple";
import { notifyUser } from "@/lib/spark-notify";
import { errorJson, json, requireSparkCouple } from "@/lib/spark-routine";

/** GET  /api/couple/intimacy/card   Our Connection Card, perspective-resolved
 *  POST /api/couple/intimacy/card   setClosest / proposeArea / agreeArea / proposeHabit / agreeHabit
 */

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA, spouseId } = resolved;

    await ensureIntimacyDefaults(db);
    const config = await getIntimacyConfig(db);
    const season = currentSeasonKey();
    const card = await syncIntimacyCardFromAnswers(db, coupleId, season);
    const spouseDoc = await resolveUserDoc(db, spouseId);

    return json({
      data: buildCardView(card, config, iAmA, spouseDoc ? userDisplayName(spouseDoc) : "Spouse"),
    });
  } catch (error) {
    console.error("GET /api/couple/intimacy/card error:", error);
    return errorJson("Internal server error", 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA, spouseId } = resolved;

    await ensureIntimacyDefaults(db);
    const config = await getIntimacyConfig(db);
    const season = currentSeasonKey();
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      values?: unknown;
      areaId?: unknown;
      habitId?: unknown;
    };
    const mySide = iAmA ? "A" : "B";

    const existing = (await db
      .collection(SKILL_ARTIFACTS_COLLECTION)
      .findOne({ coupleId, artifactId: INTIMACY_CARD })) as unknown as IntimacyCardDoc | null;
    const next: any = {
      coupleId,
      artifactId: INTIMACY_CARD,
      skill: INTIMACY_SKILL,
      season,
      version: existing?.version || 1,
      history: existing?.history || [],
      ...(existing || {}),
    };
    delete next._id;
    delete next.createdAt;

    let notify = false;

    switch (body.action) {
      case "setClosest": {
        const values = cleanClosest(config.lists.closestWhen || [], body.values);
        if (!values) return errorJson("Choose up to 3 answers", 400);
        if (mySide === "A") next.closestA = values;
        else next.closestB = values;
        break;
      }
      case "proposeArea": {
        const areaId = validId(config.lists.connectionAreas || [], body.areaId);
        if (!areaId) return errorJson("Choose an area to strengthen", 400);
        const changed = next.areaId !== areaId;
        next.areaId = areaId;
        next.areaProposedBy = mySide;
        if (changed) {
          next.areaAgreedByA = false;
          next.areaAgreedByB = false;
        }
        if (mySide === "A") next.areaAgreedByA = true;
        else next.areaAgreedByB = true;
        notify = true;
        break;
      }
      case "agreeArea": {
        if (!next.areaId) return errorJson("Choose an area to strengthen", 400);
        if (next.areaProposedBy === mySide) return errorJson("Waiting for your spouse", 400);
        if (mySide === "A") next.areaAgreedByA = true;
        else next.areaAgreedByB = true;
        notify = true;
        break;
      }
      case "proposeHabit": {
        const habitId = validId(config.lists.connectionHabits || [], body.habitId);
        if (!habitId) return errorJson("Choose a habit to try", 400);
        const changed = next.habitId !== habitId;
        next.habitId = habitId;
        next.habitProposedBy = mySide;
        if (changed) {
          next.habitAgreedByA = false;
          next.habitAgreedByB = false;
        }
        if (mySide === "A") next.habitAgreedByA = true;
        else next.habitAgreedByB = true;
        notify = true;
        break;
      }
      case "agreeHabit": {
        if (!next.habitId) return errorJson("Choose a habit to try", 400);
        if (next.habitProposedBy === mySide) return errorJson("Waiting for your spouse", 400);
        if (mySide === "A") next.habitAgreedByA = true;
        else next.habitAgreedByB = true;
        notify = true;
        break;
      }
      default:
        return errorJson("Unknown action", 400);
    }

    const wasAgreed = intimacyCardAgreed(existing);
    next.agreed = intimacyCardAgreed(next);
    const newlyAgreed = Boolean(next.agreed && !wasAgreed);
    if (newlyAgreed) {
      next.version = (existing?.version || 1) + 1;
      next.history = [
        ...(existing?.history || []).slice(-19),
        {
          version: next.version,
          agreedAt: now(),
          areaId: next.areaId ?? null,
          habitId: next.habitId ?? null,
        },
      ];
    }
    next.createdAt = existing?.createdAt || now();
    next.updatedAt = now();

    await db
      .collection(SKILL_ARTIFACTS_COLLECTION)
      .replaceOne({ coupleId, artifactId: INTIMACY_CARD }, next, { upsert: true });

    if (notify) {
      await notifyUser(db, spouseId, {
        type: "spark_connection",
        title: "Something is waiting for you",
        body: "Open the app to continue.",
        data: { route: "/spark/connection/card" },
      });
    }

    if (newlyAgreed) {
      const lesson = getLesson(config, "int-1");
      if (lesson) {
        const wasComplete = Boolean(
          await db
            .collection(LESSON_PROGRESS_COLLECTION)
            .findOne({ coupleId, lessonId: lesson.id, season, status: "completed" }),
        );
        const complete = await evaluateCompletion(db, coupleId, season, lesson, INTIMACY_RUNTIME);
        if (complete && !wasComplete) {
          await notifyUser(db, spouseId, {
            type: "spark_connection",
            title: "This month's lesson is complete",
            body: "Open the app when you have a moment.",
            data: { route: `/spark/connection/lesson/${lesson.id}` },
          });
        }
      }
    }

    const fresh = (await db
      .collection(SKILL_ARTIFACTS_COLLECTION)
      .findOne({ coupleId, artifactId: INTIMACY_CARD })) as unknown as IntimacyCardDoc | null;
    const spouseDoc = await resolveUserDoc(db, spouseId);
    return json({
      data: buildCardView(fresh, config, iAmA, spouseDoc ? userDisplayName(spouseDoc) : "Spouse"),
    });
  } catch (error) {
    console.error("POST /api/couple/intimacy/card error:", error);
    return errorJson("Internal server error", 500);
  }
}

function buildCardView(card: IntimacyCardDoc | null, config: CommConfig, iAmA: boolean, spouseName: string) {
  const mySide = iAmA ? "A" : "B";
  const closest = config.lists.closestWhen || [];
  const areas = config.lists.connectionAreas || [];
  const habits = config.lists.connectionHabits || [];

  const side = (values: string[] | null | undefined) => {
    const ids = Array.isArray(values) ? values : [];
    return {
      closestIds: ids,
      closest: ids
        .map((id) => optionLabel(closest, id))
        .filter((label): label is string => Boolean(label)),
    };
  };

  return {
    agreed: intimacyCardAgreed(card),
    version: card?.version || 1,
    spouseName,
    displayName: config.displayName || "Connection",
    options: { closest, areas, habits },
    mine: side(iAmA ? card?.closestA : card?.closestB),
    theirs: side(iAmA ? card?.closestB : card?.closestA),
    area: {
      id: card?.areaId ?? null,
      label: optionLabel(areas, card?.areaId),
      proposedByMe: Boolean(card?.areaId && card?.areaProposedBy === mySide),
      agreedByMe: Boolean(iAmA ? card?.areaAgreedByA : card?.areaAgreedByB),
      agreedBySpouse: Boolean(iAmA ? card?.areaAgreedByB : card?.areaAgreedByA),
      agreed: Boolean(card?.areaId && card?.areaAgreedByA && card?.areaAgreedByB),
    },
    habit: {
      id: card?.habitId ?? null,
      label: optionLabel(habits, card?.habitId),
      proposedByMe: Boolean(card?.habitId && card?.habitProposedBy === mySide),
      agreedByMe: Boolean(iAmA ? card?.habitAgreedByA : card?.habitAgreedByB),
      agreedBySpouse: Boolean(iAmA ? card?.habitAgreedByB : card?.habitAgreedByA),
      agreed: Boolean(card?.habitId && card?.habitAgreedByA && card?.habitAgreedByB),
    },
  };
}

function cleanClosest(list: CommOption[], input: unknown): string[] | null {
  const valid = new Set(list.map((entry) => entry.id));
  const picked = Array.isArray(input)
    ? input.map(String).filter((value) => valid.has(value))
    : [];
  const unique = Array.from(new Set(picked));
  if (!unique.length || unique.length > 3) return null;
  return unique;
}

function validId(list: CommOption[], input: unknown): string | null {
  return typeof input === "string" && list.some((entry) => entry.id === input) ? input : null;
}
