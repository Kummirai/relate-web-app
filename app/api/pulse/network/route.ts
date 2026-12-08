import { NextRequest } from "next/server";
import {
  LESSON_STATE_COLLECTION,
  taskDone,
  type CommLesson,
  type LessonStateDoc,
} from "@/lib/communication";
import { getPulsePairRow } from "@/lib/pulse-partners";
import {
  PULSE_NETWORK_SKILL,
  ensurePulseNetworkDefaults,
  getPulseNetworkConfig,
  getPulseNetworkPairState,
  pulseNetworkCardAgreed,
  requirePulseNetworkUser,
  syncPulseNetworkCard,
  type PulseNetworkCardDoc,
} from "@/lib/pulse-network";
import { LESSON_PROGRESS_COLLECTION, currentSeasonKey, isSummerBreak, monthOf, now, resolveUserDoc, userDisplayName } from "@/lib/couple";
import { errorJson, json, lessonAvailability } from "@/lib/spark-routine";

/** GET /api/pulse/network   skill home: pair state, lessons, progress */
export async function GET(request: NextRequest) {
  try {
    const base = await requirePulseNetworkUser(request);
    if ("response" in base) return base.response;
    const { db, user, club } = base;

    const pair = await getPulseNetworkPairState(db, user, club);
    if (!pair.linked) {
      return errorJson("Link an accountability partner to start this skill.", 409);
    }

    await ensurePulseNetworkDefaults(db);
    const config = await getPulseNetworkConfig(db);
    const season = currentSeasonKey();
    const reference = now();
    const currentMonth = monthOf(reference);

    const iAmA = pair.iAmA;
    const me = user._id.toString();
    const pairRow = await getPulsePairRow(db, me, club);
    const coupleId = pairRow!._id.toString();
    const partnerId = iAmA ? pairRow?.memberB : pairRow?.memberA;

    const lessonIds = config.lessons.map((lesson) => lesson.id);
    const [stateRows, progressRows, card, partnerDoc] = await Promise.all([
      db.collection(LESSON_STATE_COLLECTION).find({ coupleId, skill: PULSE_NETWORK_SKILL, season }).toArray(),
      db
        .collection(LESSON_PROGRESS_COLLECTION)
        .find({ coupleId, season, lessonId: { $in: lessonIds } })
        .toArray(),
      syncPulseNetworkCard(db, coupleId, season),
      partnerId ? resolveUserDoc(db, partnerId) : Promise.resolve(null),
    ]);

    const statesByLesson = new Map<string, LessonStateDoc[]>();
    for (const row of stateRows as unknown as LessonStateDoc[]) {
      const list = statesByLesson.get(row.lessonId) || [];
      list.push(row);
      statesByLesson.set(row.lessonId, list);
    }
    const completedIds = new Set(
      progressRows.filter((row: any) => row.status === "completed").map((row: any) => row.lessonId),
    );

    const lessons = config.lessons.map((lesson) => {
      const availability = lessonAvailability(lesson.month, reference);
      const rows = statesByLesson.get(lesson.id) || [];
      const counts = stepProgress(lesson, rows, card);
      return {
        id: lesson.id,
        order: lesson.order,
        month: lesson.month,
        title: lesson.title,
        status: lesson.status,
        available: availability.available,
        unlocksAt: availability.unlocksAt,
        completed: completedIds.has(lesson.id),
        started: rows.length > 0,
        stepsDone: counts.done,
        stepsTotal: counts.total,
      };
    });

    const published = lessons.filter((lesson) => lesson.status === "published");
    const currentLesson =
      published.find((lesson) => Number(lesson.month) === currentMonth) ||
      published.find((lesson) => !lesson.completed) ||
      published[published.length - 1] ||
      null;

    return json({
      data: {
        season: { key: season, month: currentMonth, inBreak: isSummerBreak(reference) },
        iAmA,
        displayName: config.displayName || "Networking",
        sensitive: true,
        spouseName: partnerDoc ? userDisplayName(partnerDoc) : pair.partnerName || "Your partner",
        spouseImage: partnerDoc?.image || null,
        partnerCount: 1,
        timerMinutes: config.timerMinutes,
        lessons,
        currentLessonId: currentLesson?.id ?? null,
        completedCount: lessons.filter((lesson) => lesson.completed).length,
        card: { agreed: pulseNetworkCardAgreed(card as PulseNetworkCardDoc | null) },
      },
    });
  } catch (error) {
    console.error("GET /api/pulse/network error:", error);
    return errorJson("Internal server error", 500);
  }
}

/** How many of a lesson's steps are done, for the home list. */
function stepProgress(lesson: CommLesson, states: LessonStateDoc[], card: PulseNetworkCardDoc | null) {
  if (!lesson.steps) return { done: 0, total: 0 };
  const byStep = new Map(states.map((state) => [state.stepId, state]));
  let done = 0;
  let total = 0;
  for (const step of lesson.steps) {
    if (
      step.kind === "reading" ||
      step.kind === "monthlyCheck" ||
      step.kind === "trend" ||
      step.kind === "reflection"
    ) {
      continue;
    }
    total += 1;
    if (step.kind === "card") {
      if (pulseNetworkCardAgreed(card)) done += 1;
      continue;
    }
    const state = byStep.get(step.id);
    if (step.kind === "task") {
      if (taskDone(state || null)) done += 1;
      continue;
    }
    if (step.kind === "agreement" || step.kind === "sort") {
      if (state?.agreedByA && state?.agreedByB) done += 1;
      continue;
    }
    if (state?.doneA && state?.doneB) done += 1;
  }
  return { done, total };
}
