import { NextRequest } from "next/server";
import {
  COMMUNICATION_CARD,
  COMMUNICATION_SKILL,
  LESSON_STATE_COLLECTION,
  SKILL_ARTIFACTS_COLLECTION,
  agreementView,
  cardAgreed,
  cleanAgreement,
  cleanChoices,
  ensureCommunicationDefaults,
  evaluateCompletion,
  findState,
  getCommunicationConfig,
  getLesson,
  stepView,
  taskDone,
  type CommConfig,
  type CommLesson,
  type LessonStateDoc,
} from "@/lib/communication";
import {
  LESSON_PROGRESS_COLLECTION,
  currentSeasonKey,
  now,
  resolveUserDoc,
  userDisplayName,
} from "@/lib/couple";
import { notifyUser } from "@/lib/spark-notify";
import { errorJson, json, lessonAvailability, requireSparkCouple } from "@/lib/spark-routine";

/** GET  /api/couple/communication/lessons/[lessonId]   lesson + couple state
 *  POST /api/couple/communication/lessons/[lessonId]   step actions
 */

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ lessonId: string }> },
) {
  try {
    const { lessonId } = await params;
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId } = resolved;

    await ensureCommunicationDefaults(db);
    const config = await getCommunicationConfig(db);
    const lesson = getLesson(config, lessonId);
    if (!lesson) return errorJson("Lesson not found", 404);

    const detail = await buildDetail(db, resolved, config, lesson);
    return json({ data: detail });
  } catch (error) {
    console.error("GET /api/couple/communication/lessons/[lessonId] error:", error);
    return errorJson("Internal server error", 500);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ lessonId: string }> },
) {
  try {
    const { lessonId } = await params;
    const resolved = await requireSparkCouple(request);
    if (!resolved) return errorJson("Sign in and link a couple", 401);
    const { db, coupleId, iAmA, spouseId } = resolved;

    await ensureCommunicationDefaults(db);
    const config = await getCommunicationConfig(db);
    const lesson = getLesson(config, lessonId);
    if (!lesson) return errorJson("Lesson not found", 404);
    if (lesson.status !== "published" || !lesson.steps) {
      return errorJson("This lesson is coming soon", 400);
    }
    const availability = lessonAvailability(lesson.month);
    if (!availability.available) return errorJson("This lesson has not unlocked yet", 400);

    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      stepId?: string;
      answers?: unknown;
      values?: unknown;
      minutes?: unknown;
      count?: unknown;
    };
    const step = (lesson.steps || []).find((entry) => entry.id === body.stepId);
    if (!step) return errorJson("Unknown step", 400);

    const season = currentSeasonKey();
    const base = { coupleId, skill: COMMUNICATION_SKILL, season, lessonId: lesson.id };
    const mySide = iAmA ? "A" : "B";
    const doneKey = iAmA ? "doneA" : "doneB";
    const doneAtKey = iAmA ? "doneAtA" : "doneAtB";
    const dataKey = iAmA ? "dataA" : "dataB";

    const wasComplete = Boolean(
      await db
        .collection(LESSON_PROGRESS_COLLECTION)
        .findOne({ coupleId, lessonId: lesson.id, season, status: "completed" }),
    );

    switch (body.action) {
      case "submitChoices": {
        if (step.kind !== "privateChoice") return errorJson("Not a private-answers step", 400);
        const answers = cleanChoices(step.questions, config.lists, body.answers);
        if (!answers) return errorJson("Answer every question", 400);
        const existing = await db.collection(LESSON_STATE_COLLECTION).findOne({ ...base, stepId: step.id });
        if (existing?.doneA && existing?.doneB) {
          return errorJson("These answers are already revealed", 400);
        }
        const row = await upsertStep(db, base, step.id, {
          [dataKey]: answers,
          [doneKey]: true,
          [doneAtKey]: now(),
        });
        await maybeReveal(db, row);
        await notifyUser(db, spouseId, {
          type: "spark_communication",
          title: row?.doneA && row?.doneB ? "Your answers are revealed" : "Your spouse answered — your turn",
          body:
            row?.doneA && row?.doneB
              ? "Open the lesson to read each other's answers."
              : `Answer "${lesson.title}" to see what they shared.`,
          data: { route: `/spark/communication/lesson/${lesson.id}` },
        });
        break;
      }
      case "proposeAgreement": {
        if (step.kind !== "agreement") return errorJson("Not an agreement step", 400);
        const values = cleanAgreement(step.fields, config.lists, body.values);
        if (!values) return errorJson("Choose an option for each field", 400);
        const existing = await db.collection(LESSON_STATE_COLLECTION).findOne({ ...base, stepId: step.id });
        const unchanged =
          existing?.shared && JSON.stringify(existing.shared.values) === JSON.stringify(values);
        await db.collection(LESSON_STATE_COLLECTION).updateOne(
          { ...base, stepId: step.id },
          {
            $set: {
              shared: { values, proposedBy: mySide },
              agreedByA: unchanged ? Boolean(existing?.agreedByA) : mySide === "A",
              agreedByB: unchanged ? Boolean(existing?.agreedByB) : mySide === "B",
              updatedAt: now(),
            },
            $setOnInsert: { ...base, stepId: step.id, createdAt: now() },
          },
          { upsert: true },
        );
        await notifyUser(db, spouseId, {
          type: "spark_communication",
          title: "Your spouse proposed your agreement",
          body: `Review it in "${lesson.title}".`,
          data: { route: `/spark/communication/lesson/${lesson.id}` },
        });
        break;
      }
      case "agreeAgreement": {
        if (step.kind !== "agreement") return errorJson("Not an agreement step", 400);
        const existing = await db.collection(LESSON_STATE_COLLECTION).findOne({ ...base, stepId: step.id });
        if (!existing?.shared) return errorJson("Nothing to agree to yet", 400);
        if (existing.shared.proposedBy === mySide) return errorJson("Waiting for your spouse", 400);
        await db.collection(LESSON_STATE_COLLECTION).updateOne(
          { ...base, stepId: step.id },
          { $set: { [iAmA ? "agreedByA" : "agreedByB"]: true, updatedAt: now() } },
        );
        await notifyUser(db, spouseId, {
          type: "spark_communication",
          title: "Your spouse agreed",
          body: `You are agreed on "${lesson.title}".`,
          data: { route: `/spark/communication/lesson/${lesson.id}` },
        });
        break;
      }
      case "confirmExercise": {
        if (step.kind !== "exercise") return errorJson("Not an exercise step", 400);
        const row = await upsertStep(db, base, step.id, {
          [dataKey]: { minutes: Number(body.minutes) || null },
          [doneKey]: true,
          [doneAtKey]: now(),
        });
        if (row?.doneA && row?.doneB) {
          await notifyUser(db, spouseId, {
            type: "spark_communication",
            title: "Listening practice complete",
            body: "You both finished the exercise.",
            data: { route: `/spark/communication/lesson/${lesson.id}` },
          });
        }
        break;
      }
      case "confirmTask": {
        if (step.kind !== "task") return errorJson("Not a task step", 400);
        let count: string | null = null;
        if (lesson.task?.countOptions?.length && typeof body.count === "string") {
          const valid = lesson.task.countOptions.some((option) => option.id === body.count);
          if (!valid) return errorJson("Choose how it went", 400);
          count = body.count;
        }
        await upsertStep(db, base, step.id, {
          [dataKey]: { count },
          [doneKey]: true,
          [doneAtKey]: now(),
        });
        await notifyUser(db, spouseId, {
          type: "spark_communication",
          title: "Task confirmed",
          body: `Your spouse marked the real-life task for "${lesson.title}" done.`,
          data: { route: `/spark/communication/lesson/${lesson.id}` },
        });
        break;
      }
      case "submitCheck": {
        if (step.kind !== "monthlyCheck") return errorJson("Not a check step", 400);
        const questions = lesson.monthlyCheck?.questions || [];
        const answers = cleanChoices(questions, config.lists, body.answers);
        if (!answers) return errorJson("Answer every question", 400);
        const row = await upsertStep(db, base, step.id, {
          [dataKey]: answers,
          [doneKey]: true,
          [doneAtKey]: now(),
        });
        await maybeReveal(db, row);
        break;
      }
      default:
        return errorJson("Unknown action", 400);
    }

    const complete = await evaluateCompletion(db, coupleId, season, lesson);
    if (complete && !wasComplete) {
      await notifyUser(db, spouseId, {
        type: "spark_communication",
        title: `${lesson.title} complete`,
        body: "You and your spouse finished this month's lesson.",
        data: { route: `/spark/communication/lesson/${lesson.id}` },
      });
    }

    const detail = await buildDetail(db, resolved, config, lesson);
    return json({ data: detail });
  } catch (error) {
    console.error("POST /api/couple/communication/lessons/[lessonId] error:", error);
    return errorJson("Internal server error", 500);
  }
}

type Resolved = NonNullable<Awaited<ReturnType<typeof requireSparkCouple>>>;

async function buildDetail(db: any, resolved: Resolved, config: CommConfig, lesson: CommLesson) {
  const { coupleId, iAmA, spouseId } = resolved;
  const season = currentSeasonKey();
  const mySide = iAmA ? "A" : "B";
  const availability = lessonAvailability(lesson.month, now());

  const [states, progress, card, spouseDoc] = await Promise.all([
    db
      .collection(LESSON_STATE_COLLECTION)
      .find({ coupleId, skill: COMMUNICATION_SKILL, season, lessonId: lesson.id })
      .toArray(),
    db.collection(LESSON_PROGRESS_COLLECTION).findOne({ coupleId, lessonId: lesson.id, season }),
    db.collection(SKILL_ARTIFACTS_COLLECTION).findOne({ coupleId, artifactId: COMMUNICATION_CARD }),
    resolveUserDoc(db, spouseId),
  ]);

  const stepState: Record<string, any> = {};
  for (const step of lesson.steps || []) {
    const row = findState(states as LessonStateDoc[], step.id);
    if (step.kind === "privateChoice" || step.kind === "exercise" || step.kind === "monthlyCheck") {
      stepState[step.id] = stepView(row, iAmA);
    } else if (step.kind === "agreement") {
      stepState[step.id] = {
        ...agreementView(row, iAmA),
        proposedByMe: row?.shared ? row.shared.proposedBy === mySide : false,
      };
    } else if (step.kind === "task") {
      stepState[step.id] = {
        myDone: Boolean(iAmA ? row?.doneA : row?.doneB),
        theirDone: Boolean(iAmA ? row?.doneB : row?.doneA),
        done: taskDone(row),
        count: (iAmA ? row?.dataA : row?.dataB)?.count ?? null,
      };
    } else if (step.kind === "card") {
      stepState[step.id] = { agreed: cardAgreed(card) };
    }
  }

  return {
    season,
    mySide,
    iAmA,
    spouseName: spouseDoc ? userDisplayName(spouseDoc) : "Spouse",
    timerMinutes: config.timerMinutes,
    lists: config.lists,
    available: availability.available,
    unlocksAt: availability.unlocksAt,
    completed: progress?.status === "completed",
    cardAgreed: cardAgreed(card),
    lesson: {
      id: lesson.id,
      order: lesson.order,
      month: lesson.month,
      title: lesson.title,
      status: lesson.status,
      reading: lesson.reading || null,
      sources: lesson.sources || [],
      steps: lesson.steps || [],
      task: lesson.task || null,
      monthlyCheck: lesson.monthlyCheck || null,
      outputs: lesson.outputs || [],
    },
    stepState,
  };
}

async function upsertStep(
  db: any,
  base: Record<string, unknown>,
  stepId: string,
  set: Record<string, unknown>,
) {
  const ts = now();
  await db.collection(LESSON_STATE_COLLECTION).updateOne(
    { ...base, stepId },
    {
      $set: { ...set, updatedAt: ts },
      $setOnInsert: { ...base, stepId, createdAt: ts },
    },
    { upsert: true },
  );
  return db.collection(LESSON_STATE_COLLECTION).findOne({ ...base, stepId });
}

async function maybeReveal(db: any, row: LessonStateDoc | null) {
  if (!row || row.revealedAt || !row.doneA || !row.doneB) return;
  await db
    .collection(LESSON_STATE_COLLECTION)
    .updateOne({ _id: (row as any)._id }, { $set: { revealedAt: now() } });
}
