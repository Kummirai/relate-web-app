import { NextRequest } from "next/server";
import {
  LESSON_STATE_COLLECTION,
  taskDone,
  type CommLesson,
  type LessonStateDoc,
} from "@/lib/communication";
import {
  ANCHOR_STRESS_SKILL,
  anchorStressCardAgreed,
  anchorStressNudgeFor,
  buildAnchorStressCardSections,
  ensureAnchorStressDefaults,
  getAnchorStressConfig,
  requireAnchorStressUser,
  syncAnchorStressCard,
  type AnchorStressCardDoc,
} from "@/lib/anchor-stress";
import {
  LESSON_PROGRESS_COLLECTION,
  currentSeasonKey,
  isSummerBreak,
  monthOf,
  now,
} from "@/lib/couple";
import { errorJson, json, lessonAvailability } from "@/lib/spark-routine";

/**
 * GET /api/anchor/stress   skill home: lessons, progress, card and private nudge.
 *
 * Anchor members work alone, so there is no pair state and nothing here is
 * shared with another member.
 */
export async function GET(request: NextRequest) {
  try {
    const base = await requireAnchorStressUser(request);
    if ("response" in base) return base.response;
    const { db, user } = base;

    await ensureAnchorStressDefaults(db);
    const config = await getAnchorStressConfig(db);
    const me = user._id.toString();
    const season = currentSeasonKey();
    const reference = now();
    const currentMonth = monthOf(reference);

    const lessonIds = config.lessons.map((lesson) => lesson.id);
    const [stateRows, progressRows, card] = await Promise.all([
      db
        .collection(LESSON_STATE_COLLECTION)
        .find({ coupleId: me, skill: ANCHOR_STRESS_SKILL, season })
        .toArray(),
      db
        .collection(LESSON_PROGRESS_COLLECTION)
        .find({ coupleId: me, season, lessonId: { $in: lessonIds } })
        .toArray(),
      syncAnchorStressCard(db, me, season),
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

    const nudge = await anchorStressNudgeFor(db, me, season);

    return json({
      data: {
        season: { key: season, month: currentMonth, inBreak: isSummerBreak(reference) },
        solo: true,
        displayName: config.displayName || "Stress & Wellbeing",
        sensitive: true,
        timerMinutes: config.timerMinutes,
        lessons,
        currentLessonId: currentLesson?.id ?? null,
        completedCount: lessons.filter((lesson) => lesson.completed).length,
        card: { agreed: anchorStressCardAgreed(card as AnchorStressCardDoc | null) },
        sections: await buildAnchorStressCardSections(db, me, season),
        nudge,
      },
    });
  } catch (error) {
    console.error("GET /api/anchor/stress error:", error);
    return errorJson("Internal server error", 500);
  }
}

/** How many of a lesson's steps are done, for the home list. */
function stepProgress(lesson: CommLesson, states: LessonStateDoc[], card: AnchorStressCardDoc | null) {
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
      if (anchorStressCardAgreed(card)) done += 1;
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
