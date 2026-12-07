import { NextRequest } from "next/server";
import {
  LESSON_STATE_COLLECTION,
  taskDone,
  type CommLesson,
  type LessonStateDoc,
} from "@/lib/communication";
import {
  STRESS_CARD,
  STRESS_CONFIG,
  STRESS_CONFIG_COLLECTION,
  STRESS_SKILL,
  ensureStressDefaults,
  getStressConfig,
  stressCardAgreed,
  stressNudgeFor,
  syncStressCardFromAnswers,
  type StressCardDoc,
} from "@/lib/stress";
import {
  LESSON_PROGRESS_COLLECTION,
  currentSeasonKey,
  isSummerBreak,
  monthOf,
  now,
  resolveUserDoc,
  userDisplayName,
} from "@/lib/couple";
import { errorJson, json, lessonAvailability, requireSparkCouple } from "@/lib/spark-routine";

/** GET  /api/couple/stress          skill home: lessons, progress, private nudge
 *  POST /api/couple/stress          admin: edit the skill configuration
 */
export async function GET(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA, spouseId } = resolved;

    await ensureStressDefaults(db);
    const config = await getStressConfig(db);
    const season = currentSeasonKey();
    const reference = now();
    const currentMonth = monthOf(reference);

    const lessonIds = config.lessons.map((lesson) => lesson.id);
    const [stateRows, progressRows, card, spouseDoc] = await Promise.all([
      db.collection(LESSON_STATE_COLLECTION).find({ coupleId, skill: STRESS_SKILL, season }).toArray(),
      db
        .collection(LESSON_PROGRESS_COLLECTION)
        .find({ coupleId, season, lessonId: { $in: lessonIds } })
        .toArray(),
      syncStressCardFromAnswers(db, coupleId, season),
      resolveUserDoc(db, spouseId),
    ]);

    const statesByLesson = new Map<string, LessonStateDoc[]>();
    for (const row of stateRows as LessonStateDoc[]) {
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

    const nudge = await stressNudgeFor(db, coupleId, resolved.me, iAmA, season);

    return json({
      data: {
        season: { key: season, month: currentMonth, inBreak: isSummerBreak(reference) },
        iAmA,
        displayName: config.displayName || "Wellbeing",
        sensitive: true,
        spouseName: spouseDoc ? userDisplayName(spouseDoc) : "Spouse",
        spouseImage: spouseDoc?.image || null,
        timerMinutes: config.timerMinutes,
        lessons,
        currentLessonId: currentLesson?.id ?? null,
        completedCount: lessons.filter((lesson) => lesson.completed).length,
        card: { agreed: stressCardAgreed(card as StressCardDoc | null) },
        nudge,
      },
    });
  } catch (error) {
    console.error("GET /api/couple/stress error:", error);
    return errorJson("Internal server error", 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    if (resolved.user.role !== "admin") return errorJson("Admin access required", 403);
    const { db } = resolved;

    const body = (await request.json().catch(() => ({}))) as {
      timerMinutes?: unknown;
      displayName?: unknown;
      lists?: Record<string, unknown>;
      help?: { message?: unknown; contacts?: unknown };
      lessons?: unknown;
    };

    const update: Record<string, unknown> = { updatedAt: now(), sensitive: true };
    if (body.timerMinutes != null && Number.isFinite(Number(body.timerMinutes))) {
      update.timerMinutes = Math.max(1, Math.round(Number(body.timerMinutes)));
    }
    if (typeof body.displayName === "string" && body.displayName.trim()) {
      update.displayName = body.displayName.trim();
    }
    if (body.lists && typeof body.lists === "object") {
      const lists: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(body.lists)) {
        if (Array.isArray(value)) lists[key] = value;
      }
      update.lists = lists;
    }
    if (body.help && typeof body.help === "object") {
      update.help = {
        ...(typeof body.help.message === "string" ? { message: body.help.message } : {}),
        ...(Array.isArray(body.help.contacts) ? { contacts: body.help.contacts } : {}),
      };
    }
    if (Array.isArray(body.lessons)) {
      const current = await getStressConfig(db);
      const byId = new Map<string, CommLesson>(current.lessons.map((lesson) => [lesson.id, lesson]));
      for (const incoming of body.lessons as any[]) {
        if (!incoming || typeof incoming.id !== "string") continue;
        const existing = byId.get(incoming.id);
        if (!existing) continue;
        const merged = { ...existing, ...incoming };
        if (hasTypedAnswers(merged)) {
          return errorJson(
            "This skill does not allow typed answers. Remove the free-text field before saving.",
            400,
          );
        }
        byId.set(incoming.id, merged);
      }
      update.lessons = Array.from(byId.values());
    }

    await db.collection(STRESS_CONFIG_COLLECTION).updateOne(
      { _id: "stress_skill_config" as any },
      { $set: update, $setOnInsert: { ...STRESS_CONFIG, sensitive: true, createdAt: now() } },
      { upsert: true },
    );

    return json({ data: { ok: true } });
  } catch (error) {
    console.error("POST /api/couple/stress error:", error);
    return errorJson("Internal server error", 500);
  }
}

/** True when a lesson would store anything the spouse typed. */
function hasTypedAnswers(lesson: CommLesson): boolean {
  const steps = lesson.steps || [];
  if (
    steps.some(
      (step) =>
        step.kind === "textExchange" ||
        (step.kind === "sentenceBuilder" && Boolean(step.freeText)) ||
        (step.kind === "privateChoice" && step.questions.some((question) => question.kind === "text")),
    )
  ) {
    return true;
  }
  return (lesson.monthlyCheck?.questions || []).some((question) => question.kind === "text");
}

/** How many of a lesson's couple-work steps are done, for the home list. */
function stepProgress(lesson: CommLesson, states: LessonStateDoc[], card: StressCardDoc | null) {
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
      if (stressCardAgreed(card)) done += 1;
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
