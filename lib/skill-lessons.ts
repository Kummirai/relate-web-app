/**
 * Shared lesson route engine for Spark skills.
 *
 * Communication and Connection (Intimacy) run the same step machine. Each
 * skill supplies its identifiers, config accessors and notification type; this
 * module owns the request handling, reveal rules and completion checks.
 */

import type { Db } from "mongodb";
import { NextRequest } from "next/server";
import {
  LESSON_STATE_COLLECTION,
  SKILL_ARTIFACTS_COLLECTION,
  agreementView,
  buildCardSections,
  buildTrend,
  cleanAgreement,
  cleanBalancer,
  cleanBuilder,
  cleanChoices,
  cleanSort,
  evaluateCompletion,
  findState,
  getLesson,
  normalizeAgreementValues,
  resolveBuilderSituations,
  saveLessonSummary,
  sortItems,
  sortView,
  taskDone,
  visibleChoiceView,
  type CommConfig,
  type CommLesson,
  type LessonStateDoc,
} from "./communication";
import { resolveSources } from "./sources";
import {
  LESSON_PROGRESS_COLLECTION,
  currentSeasonKey,
  now,
  resolveUserDoc,
  userDisplayName,
} from "./couple";
import { notifyUser } from "./spark-notify";
import { errorJson, json, lessonAvailability, requireSparkCouple } from "./spark-routine";

export type SkillLessonContext = {
  /** Skill id stored on every lesson-state row. */
  skill: string;
  /** Shared card artifact id. */
  cardId: string;
  /** Sensitive skills: no typed answers and generic notification wording. */
  sensitive: boolean;
  /** Mobile route prefix, e.g. "/spark/communication". */
  routeBase: string;
  /**
   * Prefix for the same skill run by another club. Prime members work through
   * identical lessons on their own screens, so their notifications have to
   * point at `/prime/...` rather than `/pulse/...`.
   */
  primeRouteBase?: string;
  /** Notification `type` value. */
  notifyType: string;
  /** Skill-specific season summary that bumps the card version when saved. */
  seasonSummaryId?: string;
  ensureDefaults: (db: Db) => Promise<void>;
  getConfig: (db: Db) => Promise<CommConfig>;
  cardAgreed: (card: any) => boolean;
  /**
   * Resolves the acting pair. Defaults to the Spark couple link. Pulse skills
   * pass a resolver that maps an accountability-partner pair onto the same
   * two-sided engine.
   */
  resolve?: (request: NextRequest) => Promise<Resolved | null>;
  /**
   * Solo skills (Anchor) are worked through by one member with no partner. The
   * engine stays two-sided underneath: an answer is written on both sides of
   * the member's own state row so the shared reveal, completion and card rules
   * all pass untouched, and the partner half is then stripped from the payload
   * and no notification is ever sent.
   */
  solo?: boolean;
};

type Resolved = NonNullable<Awaited<ReturnType<typeof requireSparkCouple>>>;

/**
 * Which club's screens a pair's notifications open. The Pulse pair resolver
 * reports the club it authenticated, so a Prime pair never lands on Pulse.
 */
function routeBaseOf(ctx: SkillLessonContext, resolved: Resolved): string {
  const club = (resolved as { club?: string }).club;
  return club === "prime" && ctx.primeRouteBase ? ctx.primeRouteBase : ctx.routeBase;
}

export async function skillLessonGET(
  request: NextRequest,
  params: Promise<{ lessonId: string }>,
  ctx: SkillLessonContext,
) {
  try {
    const { lessonId } = await params;
    const resolved = await (ctx.resolve ?? requireSparkCouple)(request);
    if (!resolved) return errorJson(unauthorizedMessage(ctx), 401);
    const { db } = resolved;

    await ctx.ensureDefaults(db);
    const config = await ctx.getConfig(db);
    const lesson = getLesson(config, lessonId);
    if (!lesson) return errorJson("Lesson not found", 404);

    const detail = await buildDetail(db, resolved, config, lesson, ctx);
    void maybeRemindChallenge(db, resolved, lesson, ctx).catch(() => undefined);
    return json({ data: detail });
  } catch (error) {
    console.error(`GET /api/couple/${ctx.skill}/lessons/[lessonId] error:`, error);
    return errorJson("Internal server error", 500);
  }
}

function unauthorizedMessage(ctx: SkillLessonContext) {
  return ctx.solo ? "Sign in to use this skill." : "Sign in and link an accountability partner";
}

/**
 * Solo rows carry one member's answer on both sides, so the mirrored half is
 * written whenever the member's own half is.
 */
type SoloKeys = {
  data: string;
  done: string;
  at: string;
  otherData: string;
  otherDone: string;
  otherAt: string;
};

function soloMirrorKeys(iAmA: boolean, dataKey: string, doneKey: string, doneAtKey: string): SoloKeys {
  return {
    data: dataKey,
    done: doneKey,
    at: doneAtKey,
    otherData: iAmA ? "dataB" : "dataA",
    otherDone: iAmA ? "doneB" : "doneA",
    otherAt: iAmA ? "doneAtB" : "doneAtA",
  };
}

function soloMirror(solo: boolean, set: Record<string, unknown>, keys: SoloKeys) {
  if (!solo) return set;
  const out = { ...set };
  if (keys.data in set) out[keys.otherData] = set[keys.data];
  if (keys.done in set) out[keys.otherDone] = set[keys.done];
  if (keys.at in set) out[keys.otherAt] = set[keys.at];
  return out;
}

export async function skillLessonPOST(
  request: NextRequest,
  params: Promise<{ lessonId: string }>,
  ctx: SkillLessonContext,
) {
  try {
    const { lessonId } = await params;
    const resolved = await (ctx.resolve ?? requireSparkCouple)(request);
    if (!resolved) return errorJson(unauthorizedMessage(ctx), 401);
    const { db, coupleId, iAmA, spouseId } = resolved;

    await ctx.ensureDefaults(db);
    const config = await ctx.getConfig(db);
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
      text?: unknown;
      scenarioId?: unknown;
      responseId?: unknown;
      flags?: unknown;
    };
    const step = (lesson.steps || []).find((entry) => entry.id === body.stepId);
    if (!step) return errorJson("Unknown step", 400);
    if (
      ctx.sensitive &&
      (step.kind === "textExchange" || (step.kind === "sentenceBuilder" && step.freeText))
    ) {
      return errorJson("This skill does not allow typed answers", 400);
    }

    const season = currentSeasonKey();
    const base = { coupleId, skill: ctx.skill, season, lessonId: lesson.id };
    const mySide = iAmA ? "A" : "B";
    const doneKey = iAmA ? "doneA" : "doneB";
    const doneAtKey = iAmA ? "doneAtA" : "doneAtB";
    const dataKey = iAmA ? "dataA" : "dataB";
    const extraKey = iAmA ? "extraA" : "extraB";
    const lessonRoute = `${routeBaseOf(ctx, resolved)}/lesson/${lesson.id}`;
    const solo = Boolean(ctx.solo);
    const mirror = soloMirrorKeys(iAmA, dataKey, doneKey, doneAtKey);

    /** Writes a step, mirroring the member's own answer when they work alone. */
    const writeStep = (stepId: string, set: Record<string, unknown>) =>
      upsertStep(db, base, stepId, soloMirror(solo, set, mirror));

    /** A solo skill has no partner, so nothing is ever sent to `spouseId`. */
    const ping = (event: NotifyEvent, extra: { both?: boolean; title?: string } = {}) =>
      solo ? Promise.resolve() : notifyAction(db, spouseId, ctx, event, lessonRoute, extra);

    const wasComplete = Boolean(
      await db
        .collection(LESSON_PROGRESS_COLLECTION)
        .findOne({ coupleId, lessonId: lesson.id, season, status: "completed" }),
    );

    const lessonStates = async () =>
      (await db
        .collection(LESSON_STATE_COLLECTION)
        .find({ ...base })
        .toArray()) as unknown as LessonStateDoc[];

    switch (body.action) {
      case "submitChoices": {
        if (step.kind !== "privateChoice") return errorJson("Not a private-answers step", 400);
        const answers = cleanChoices(step.questions, config.lists, body.answers);
        if (!answers) {
          return errorJson(
            ctx.sensitive
              ? "Finish each question or choose Prefer not to answer now"
              : "Answer every question",
            400,
          );
        }
        const existing = await db.collection(LESSON_STATE_COLLECTION).findOne({ ...base, stepId: step.id });
        if (!solo && existing?.doneA && existing?.doneB) {
          return errorJson("These answers are already revealed", 400);
        }
        const row = await writeStep(step.id, {
          [dataKey]: answers,
          [doneKey]: true,
          [doneAtKey]: now(),
        });
        await maybeReveal(db, row);
        await ping("submitted", {
          both: Boolean(row?.doneA && row?.doneB),
          title: lesson.title,
        });
        break;
      }
      case "proposeAgreement": {
        if (step.kind !== "agreement") return errorJson("Not an agreement step", 400);
        const values = cleanAgreement(step.fields, config.lists, body.values);
        if (!values) return errorJson("Choose an option for each field", 400);
        const existing = await db.collection(LESSON_STATE_COLLECTION).findOne({ ...base, stepId: step.id });
        const unchanged =
          existing?.shared &&
          JSON.stringify(normalizeAgreementValues(existing.shared.values)) === JSON.stringify(values);
        await db.collection(LESSON_STATE_COLLECTION).updateOne(
          { ...base, stepId: step.id },
          {
            $set: {
              shared: { values, proposedBy: mySide },
              agreedByA: solo || (unchanged ? Boolean(existing?.agreedByA) : mySide === "A"),
              agreedByB: solo || (unchanged ? Boolean(existing?.agreedByB) : mySide === "B"),
              updatedAt: now(),
            },
            $setOnInsert: { ...base, stepId: step.id, createdAt: now() },
          },
          { upsert: true },
        );
        await ping("proposal", { title: lesson.title });
        break;
      }
      case "agreeAgreement": {
        if (step.kind !== "agreement") return errorJson("Not an agreement step", 400);
        const existing = await db.collection(LESSON_STATE_COLLECTION).findOne({ ...base, stepId: step.id });
        if (!existing?.shared) return errorJson("Nothing to agree to yet", 400);
        if (!solo && existing.shared.proposedBy === mySide) return errorJson("Waiting for your spouse", 400);
        await db.collection(LESSON_STATE_COLLECTION).updateOne(
          { ...base, stepId: step.id },
          { $set: { [iAmA ? "agreedByA" : "agreedByB"]: true, updatedAt: now() } },
        );
        await ping("agreed", { title: lesson.title });
        break;
      }
      case "proposeSort": {
        if (step.kind !== "sort") return errorJson("Not a sorting step", 400);
        const states = await lessonStates();
        const items = sortItems(step, states, config.lists);
        if (!items.length) return errorJson("Answer privately first, then sort together", 400);
        const values = cleanSort(step.groups, items, body.values);
        if (!values) return errorJson("Place every item in a group", 400);
        const existing = await db.collection(LESSON_STATE_COLLECTION).findOne({ ...base, stepId: step.id });
        const unchanged =
          existing?.shared &&
          JSON.stringify(normalizeAgreementValues(existing.shared.values)) === JSON.stringify(values);
        await db.collection(LESSON_STATE_COLLECTION).updateOne(
          { ...base, stepId: step.id },
          {
            $set: {
              shared: { values, proposedBy: mySide },
              agreedByA: solo || (unchanged ? Boolean(existing?.agreedByA) : mySide === "A"),
              agreedByB: solo || (unchanged ? Boolean(existing?.agreedByB) : mySide === "B"),
              updatedAt: now(),
            },
            $setOnInsert: { ...base, stepId: step.id, createdAt: now() },
          },
          { upsert: true },
        );
        await ping("proposal", { title: lesson.title });
        break;
      }
      case "agreeSort": {
        if (step.kind !== "sort") return errorJson("Not a sorting step", 400);
        const existing = await db.collection(LESSON_STATE_COLLECTION).findOne({ ...base, stepId: step.id });
        if (!existing?.shared) return errorJson("Nothing to agree to yet", 400);
        if (!solo && existing.shared.proposedBy === mySide) return errorJson("Waiting for your spouse", 400);
        await db.collection(LESSON_STATE_COLLECTION).updateOne(
          { ...base, stepId: step.id },
          { $set: { [iAmA ? "agreedByA" : "agreedByB"]: true, updatedAt: now() } },
        );
        await ping("agreed", { title: lesson.title });
        break;
      }
      case "confirmExercise": {
        if (step.kind !== "exercise" && step.kind !== "breathing") {
          return errorJson("Not an exercise step", 400);
        }
        const row = await writeStep(step.id, {
          [dataKey]: { minutes: Number(body.minutes) || null },
          [doneKey]: true,
          [doneAtKey]: now(),
        });
        if (row?.doneA && row?.doneB) {
          await ping("exercise", { title: lesson.title });
        }
        break;
      }
      case "submitBalancer": {
        if (step.kind !== "thoughtBalancer") return errorJson("Not a thought-balancer step", 400);
        const answers = cleanBalancer(step, config.lists, body.answers);
        if (!answers) return errorJson("Build a chain for each scenario", 400);
        const existing = await db.collection(LESSON_STATE_COLLECTION).findOne({ ...base, stepId: step.id });
        if (!solo && existing?.doneA && existing?.doneB) {
          return errorJson("These are already revealed", 400);
        }
        const row = await writeStep(step.id, {
          [dataKey]: answers,
          [doneKey]: true,
          [doneAtKey]: now(),
        });
        await maybeReveal(db, row);
        await ping("message", {
          both: Boolean(row?.doneA && row?.doneB),
          title: lesson.title,
        });
        break;
      }
      case "confirmScenario": {
        if (step.kind !== "scenario") return errorJson("Not a scenario step", 400);
        const valid = new Set(step.scenarios.map((entry) => entry.id));
        const scenarioId = typeof body.scenarioId === "string" && valid.has(body.scenarioId) ? body.scenarioId : null;
        if (!scenarioId) return errorJson("Choose a scenario", 400);
        const row = await writeStep(step.id, {
          [dataKey]: { scenarioId },
          [doneKey]: true,
          [doneAtKey]: now(),
        });
        if (row?.doneA && row?.doneB) {
          await ping("scenario", { title: lesson.title });
        }
        break;
      }
      case "submitBuilder": {
        if (step.kind !== "sentenceBuilder") return errorJson("Not a builder step", 400);
        const states = await lessonStates();
        const situations = resolveBuilderSituations(step, states, config.lists);
        if (step.situationStepId && !situations.length) {
          return errorJson("Agree your situations first", 400);
        }
        const answers = cleanBuilder(
          step,
          config.lists,
          situations.map((entry) => entry.id),
          body.answers,
        );
        if (!answers) return errorJson("Choose an option for each part", 400);
        const existing = findState(states, step.id);
        if (!solo && existing?.doneA && existing?.doneB) {
          return errorJson("These are already revealed", 400);
        }
        const row = await writeStep(step.id, {
          [dataKey]: answers,
          [doneKey]: true,
          [doneAtKey]: now(),
        });
        await maybeReveal(db, row);
        await ping("message", {
          both: Boolean(row?.doneA && row?.doneB),
          title: lesson.title,
        });
        break;
      }
      case "respondBuilder": {
        if (step.kind !== "sentenceBuilder") return errorJson("Not a builder step", 400);
        const existing = findState(await lessonStates(), step.id);
        if (!existing?.doneA || !existing?.doneB) {
          return errorJson("Wait until you have both submitted", 400);
        }
        let responseId: string | null = null;
        if (step.responseListId) {
          const valid = new Set((config.lists[step.responseListId] || []).map((entry) => entry.id));
          if (typeof body.responseId === "string" && valid.has(body.responseId)) responseId = body.responseId;
          if (!responseId) return errorJson("Choose your response", 400);
        }
        await db.collection(LESSON_STATE_COLLECTION).updateOne(
          { _id: (existing as any)._id },
          { $set: { [extraKey]: { responseId, respondedAt: now() }, updatedAt: now() } },
        );
        break;
      }
      case "submitText": {
        if (step.kind !== "textExchange") return errorJson("Not a text step", 400);
        const text = typeof body.text === "string" ? body.text.trim() : "";
        if (!text) return errorJson("Write your message first", 400);
        if (text.length > step.maxLength) return errorJson(`Keep it to ${step.maxLength} characters`, 400);
        const existing = findState(await lessonStates(), step.id);
        if (!solo && existing?.doneA && existing?.doneB) {
          return errorJson("These are already revealed", 400);
        }
        const row = await writeStep(step.id, {
          [dataKey]: { text },
          [doneKey]: true,
          [doneAtKey]: now(),
        });
        await maybeReveal(db, row);
        await ping("message", {
          both: Boolean(row?.doneA && row?.doneB),
          title: lesson.title,
        });
        break;
      }
      case "confirmRead": {
        if (step.kind !== "textExchange" && step.kind !== "sentenceBuilder") {
          return errorJson("Not a reveal step", 400);
        }
        const existing = findState(await lessonStates(), step.id);
        if (!existing?.doneA || !existing?.doneB) {
          return errorJson("Wait until you have both submitted", 400);
        }
        await db.collection(LESSON_STATE_COLLECTION).updateOne(
          { _id: (existing as any)._id },
          { $set: { [extraKey]: { ...(existing as any)[extraKey], read: true, readAt: now() }, updatedAt: now() } },
        );
        break;
      }
      case "startChallenge": {
        if (step.kind !== "dailyChallenge") return errorJson("Not a challenge step", 400);
        const existing = await db.collection(LESSON_STATE_COLLECTION).findOne({ ...base, stepId: step.id });
        if (!existing) {
          await db.collection(LESSON_STATE_COLLECTION).insertOne({
            ...base,
            stepId: step.id,
            startedAt: now(),
            remindedOn: [],
            updatedAt: now(),
            createdAt: now(),
          } as any);
        } else if (!existing.startedAt) {
          await db.collection(LESSON_STATE_COLLECTION).updateOne(
            { _id: (existing as any)._id },
            { $set: { startedAt: now(), updatedAt: now() } },
          );
        }
        break;
      }
      case "checkIn": {
        if (step.kind !== "dailyChallenge") return errorJson("Not a challenge step", 400);
        const existing = await db.collection(LESSON_STATE_COLLECTION).findOne({ ...base, stepId: step.id });
        const today = dayKey();
        const mine: string[] = Array.isArray((existing as any)?.[dataKey]?.dates)
          ? (existing as any)[dataKey].dates
          : [];
        if (!mine.includes(today) && mine.length < step.days) mine.push(today);
        await writeStep(step.id, {
          startedAt: existing?.startedAt || now(),
          [dataKey]: { dates: mine },
          [doneKey]: true,
          [doneAtKey]: (existing as any)?.[doneAtKey] || now(),
        });
        break;
      }
      case "submitReview": {
        if (step.kind !== "review") return errorJson("Not a review step", 400);
        const flags = normalizeFlags(body.flags);
        if (!flags) return errorJson("Flag each item", 400);
        const row = await writeStep(step.id, {
          [dataKey]: { flags },
          [doneKey]: true,
          [doneAtKey]: now(),
        });
        await maybeReveal(db, row);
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
        await writeStep(step.id, {
          [dataKey]: { count },
          [doneKey]: true,
          [doneAtKey]: now(),
        });
        await ping("task", { title: lesson.title });
        break;
      }
      case "submitCheck": {
        if (step.kind !== "monthlyCheck") return errorJson("Not a check step", 400);
        const questions = lesson.monthlyCheck?.questions || [];
        const states = await lessonStates();
        const challengeStep = (lesson.steps || []).find((entry) => entry.kind === "dailyChallenge");
        const challengeState = challengeStep ? findState(states, challengeStep.id) : null;
        const challengeDays = Array.isArray((challengeState as any)?.[dataKey]?.dates)
          ? String((challengeState as any)[dataKey].dates.length)
          : "0";
        const autoValues: Record<string, string> = {};
        for (const question of questions) {
          if (question.kind === "auto") autoValues[question.id] = challengeDays;
        }
        const answers = cleanChoices(questions, config.lists, body.answers, autoValues);
        if (!answers) {
          return errorJson(
            ctx.sensitive
              ? "Finish each question or choose Prefer not to answer now"
              : "Answer every question",
            400,
          );
        }
        const row = await writeStep(step.id, {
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

    const complete = await evaluateCompletion(db, coupleId, season, lesson, runtimeOf(ctx));
    if (complete && !wasComplete) {
      await maybeSaveSummary(db, coupleId, season, config, lesson, resolved, ctx);
      await ping("complete", { title: lesson.title });
    }

    const detail = await buildDetail(db, resolved, config, lesson, ctx);
    return json({ data: detail });
  } catch (error) {
    console.error(`POST /api/couple/${ctx.skill}/lessons/[lessonId] error:`, error);
    return errorJson("Internal server error", 500);
  }
}

function runtimeOf(ctx: SkillLessonContext) {
  return {
    skill: ctx.skill,
    cardId: ctx.cardId,
    cardAgreed: ctx.cardAgreed,
    seasonSummaryId: ctx.seasonSummaryId,
  };
}

type NotifyEvent =
  | "submitted"
  | "message"
  | "proposal"
  | "agreed"
  | "exercise"
  | "scenario"
  | "task"
  | "complete";

/**
 * Communication keeps its specific wording. Sensitive skills never name the
 * topic, the lesson or the skill in a notification.
 */
async function notifyAction(
  db: Db,
  spouseId: string,
  ctx: SkillLessonContext,
  event: NotifyEvent,
  route: string,
  extra: { both?: boolean; title?: string } = {},
) {
  if (ctx.sensitive) {
    const copy =
      event === "complete"
        ? { title: "This month's lesson is complete", body: "Open the app when you have a moment." }
        : event === "proposal" || event === "agreed"
          ? { title: "Something is waiting for you", body: "Open the app to continue." }
          : { title: "Your partner has submitted", body: "Open the app to continue." };
    await notifyUser(db, spouseId, {
      type: ctx.notifyType,
      ...copy,
      data: { route },
    });
    return;
  }

  const title = extra.title || "this lesson";
  let copy: { title: string; body: string };
  switch (event) {
    case "submitted":
      copy = extra.both
        ? { title: "Your answers are revealed", body: "Open the lesson to read each other's answers." }
        : { title: "Your spouse answered — your turn", body: `Answer "${title}" to see what they shared.` };
      break;
    case "message":
      copy = extra.both
        ? { title: "Your messages are revealed", body: "Open the lesson to read each other's messages." }
        : { title: "Your spouse submitted — your turn", body: `Submit yours in "${title}" to see theirs.` };
      break;
    case "proposal":
      copy = { title: "Your spouse proposed your agreement", body: `Review it in "${title}".` };
      break;
    case "agreed":
      copy = { title: "Your spouse agreed", body: `You are agreed on "${title}".` };
      break;
    case "exercise":
      copy = { title: "Exercise complete", body: "You both finished the exercise." };
      break;
    case "scenario":
      copy = { title: "Scenario practice complete", body: "You both finished the practice together." };
      break;
    case "task":
      copy = { title: "Task confirmed", body: `Your spouse marked the real-life task for "${title}" done.` };
      break;
    case "complete":
      copy = { title: `${title} complete`, body: "You and your spouse finished this month's lesson." };
      break;
  }
  await notifyUser(db, spouseId, {
    type: ctx.notifyType,
    ...copy,
    data: { route },
  });
}

async function buildDetail(
  db: any,
  resolved: Resolved,
  config: CommConfig,
  lesson: CommLesson,
  ctx: SkillLessonContext,
) {
  const { coupleId, iAmA } = resolved;
  const solo = Boolean(ctx.solo);
  const season = currentSeasonKey();
  const mySide = iAmA ? "A" : "B";
  const availability = lessonAvailability(lesson.month, now());
  const steps = lesson.steps || [];
  const needsSeasonStates = steps.some(
    (step) => step.kind === "trend" || step.kind === "review" || step.kind === "sort",
  );

  const [lessonRows, seasonRows, progress, card, spouseDoc] = await Promise.all([
    db
      .collection(LESSON_STATE_COLLECTION)
      .find({ coupleId, skill: ctx.skill, season, lessonId: lesson.id })
      .toArray(),
    needsSeasonStates
      ? db
          .collection(LESSON_STATE_COLLECTION)
          .find({ coupleId, skill: ctx.skill, season })
          .toArray()
      : Promise.resolve([]),
    db.collection(LESSON_PROGRESS_COLLECTION).findOne({ coupleId, lessonId: lesson.id, season }),
    db.collection(SKILL_ARTIFACTS_COLLECTION).findOne({ coupleId, artifactId: ctx.cardId }),
    solo ? Promise.resolve(null) : resolveUserDoc(db, resolved.spouseId),
  ]);
  const states = lessonRows as LessonStateDoc[];
  const allStates = (seasonRows.length ? seasonRows : lessonRows) as LessonStateDoc[];
  const stepState: Record<string, any> = {};
  for (const step of steps) {
    const row = findState(states, step.id);
    if (step.kind === "privateChoice" || step.kind === "monthlyCheck") {
      const questions = step.kind === "monthlyCheck" ? lesson.monthlyCheck?.questions || [] : step.questions;
      stepState[step.id] = {
        ...visibleChoiceView(questions, row, iAmA),
        myExtra: (iAmA ? row?.extraA : row?.extraB) ?? null,
        theirExtra: row?.doneA && row?.doneB ? ((iAmA ? row?.extraB : row?.extraA) ?? null) : null,
      };
    } else if (
      step.kind === "exercise" ||
      step.kind === "breathing" ||
      step.kind === "review" ||
      step.kind === "textExchange" ||
      step.kind === "thoughtBalancer"
    ) {
      stepState[step.id] = {
        ...stepViewForText(row, iAmA),
        myExtra: (iAmA ? row?.extraA : row?.extraB) ?? null,
        theirExtra: row?.doneA && row?.doneB ? ((iAmA ? row?.extraB : row?.extraA) ?? null) : null,
      };
    } else if (step.kind === "agreement") {
      stepState[step.id] = {
        ...agreementView(row, iAmA),
        proposedByMe: row?.shared ? row.shared.proposedBy === mySide : false,
      };
    } else if (step.kind === "sort") {
      stepState[step.id] = sortView(step, row, allStates, config.lists, iAmA);
    } else if (step.kind === "reflection") {
      stepState[step.id] = { onDevice: true };
    } else if (step.kind === "task") {
      stepState[step.id] = {
        myDone: Boolean(iAmA ? row?.doneA : row?.doneB),
        theirDone: Boolean(iAmA ? row?.doneB : row?.doneA),
        done: taskDone(row),
        count: (iAmA ? row?.dataA : row?.dataB)?.count ?? null,
      };
    } else if (step.kind === "card") {
      stepState[step.id] = { agreed: ctx.cardAgreed(card) };
    } else if (step.kind === "sentenceBuilder") {
      stepState[step.id] = {
        ...stepViewForText(row, iAmA),
        myExtra: (iAmA ? row?.extraA : row?.extraB) ?? null,
        theirExtra: row?.doneA && row?.doneB ? ((iAmA ? row?.extraB : row?.extraA) ?? null) : null,
        situations: resolveBuilderSituations(step, states, config.lists),
      };
    } else if (step.kind === "scenario") {
      stepState[step.id] = {
        myDone: Boolean(iAmA ? row?.doneA : row?.doneB),
        theirDone: Boolean(iAmA ? row?.doneB : row?.doneA),
        myScenarioId: (iAmA ? row?.dataA : row?.dataB)?.scenarioId ?? null,
      };
    } else if (step.kind === "dailyChallenge") {
      const myDates: string[] = (iAmA ? row?.dataA : row?.dataB)?.dates ?? [];
      const theirDates: string[] = (iAmA ? row?.dataB : row?.dataA)?.dates ?? [];
      stepState[step.id] = {
        started: Boolean(row?.startedAt),
        myCount: myDates.length,
        theirCount: theirDates.length,
        myDates,
        checkedToday: myDates.includes(dayKey()),
      };
    } else if (step.kind === "trend") {
      stepState[step.id] = {
        ...buildTrend(config, allStates, iAmA, step.summaryLessons || []),
      };
    }
  }

  return {
    season,
    mySide,
    iAmA,
    /** Solo skills have no partner: nothing named "their*" leaves the server. */
    solo,
    spouseName: solo ? null : spouseDoc ? userDisplayName(spouseDoc) : "Spouse",
    timerMinutes: config.timerMinutes,
    displayName: config.displayName || null,
    sensitive: Boolean(config.sensitive),
    lists: config.lists,
    available: availability.available,
    unlocksAt: availability.unlocksAt,
    completed: progress?.status === "completed",
    cardAgreed: ctx.cardAgreed(card),
    cardSections: scrubSolo(buildCardSections(config, allStates, iAmA), solo),
    lesson: {
      id: lesson.id,
      order: lesson.order,
      month: lesson.month,
      title: lesson.title,
      status: lesson.status,
      reading: lesson.reading || null,
      sources: lesson.sources?.length ? lesson.sources : await resolveSources(db, lesson.sourceIds),
      steps,
      task: lesson.task || null,
      monthlyCheck: lesson.monthlyCheck || null,
      outputs: lesson.outputs || [],
    },
    stepState: scrubSolo(stepState, solo),
  };
}

/** Partner-side fields kept on a solo row for the two-sided engine, never sent. */
const PARTNER_FIELDS = new Set([
  "theirData",
  "theirDone",
  "theirExtra",
  "theirCount",
  "theirDates",
  "theirs",
  "agreedBySpouse",
]);

export function scrubSolo<T>(value: T, solo: boolean): T {
  if (!solo || !value || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    for (const entry of value) scrubSolo(entry, solo);
    return value;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (PARTNER_FIELDS.has(key)) delete record[key];
    else scrubSolo(record[key], solo);
  }
  return value;
}

/** Plain reveal view for steps without per-question skip rules. */
function stepViewForText(row: LessonStateDoc | null, iAmA: boolean) {
  if (!row) {
    return { myDone: false, theirDone: false, revealed: false, myData: null, theirData: null };
  }
  const revealed = Boolean(row.revealedAt) || Boolean(row.doneA && row.doneB);
  return {
    myDone: Boolean(iAmA ? row.doneA : row.doneB),
    theirDone: Boolean(iAmA ? row.doneB : row.doneA),
    revealed,
    myData: (iAmA ? row.dataA : row.dataB) ?? null,
    theirData: revealed ? ((iAmA ? row.dataB : row.dataA) ?? null) : null,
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

async function maybeSaveSummary(
  db: any,
  coupleId: string,
  season: string,
  config: CommConfig,
  lesson: CommLesson,
  resolved: Resolved,
  ctx: SkillLessonContext,
) {
  if (!lesson.summary) return;
  try {
    const allStates = (await db
      .collection(LESSON_STATE_COLLECTION)
      .find({ coupleId, skill: ctx.skill, season })
      .toArray()) as LessonStateDoc[];
    await saveLessonSummary(
      db,
      coupleId,
      season,
      config,
      lesson,
      allStates,
      resolved.iAmA,
      runtimeOf(ctx),
    );
  } catch {
    // A summary must never block completing the lesson.
  }
}

function dayKey(reference: Date = now()): string {
  return reference.toISOString().slice(0, 10);
}

function normalizeFlags(input: unknown): Record<string, string> | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const flags: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key.length > 160) return null;
    if (value !== "keep" && value !== "change") return null;
    flags[key] = value;
  }
  if (!Object.keys(flags).length) return null;
  return flags;
}

/** One gentle push per day to the spouse who has not tapped "Done today". */
async function maybeRemindChallenge(
  db: any,
  resolved: Resolved,
  lesson: CommLesson,
  ctx: SkillLessonContext,
) {
  if (ctx.solo) return;
  const step = (lesson.steps || []).find((entry) => entry.kind === "dailyChallenge");
  if (!step || step.kind !== "dailyChallenge") return;
  const season = currentSeasonKey();
  const row = await db.collection(LESSON_STATE_COLLECTION).findOne({
    coupleId: resolved.coupleId,
    skill: ctx.skill,
    season,
    lessonId: lesson.id,
    stepId: step.id,
  });
  if (!row?.startedAt) return;
  const end = new Date(row.startedAt).getTime() + step.days * 24 * 60 * 60 * 1000;
  if (Date.now() > end) return;
  const today = dayKey();
  if (Array.isArray(row.remindedOn) && row.remindedOn.includes(today)) return;
  const spouseDates: string[] = (resolved.iAmA ? row?.dataB : row?.dataA)?.dates ?? [];
  if (spouseDates.includes(today)) return;
  await db
    .collection(LESSON_STATE_COLLECTION)
    .updateOne({ _id: row._id }, { $addToSet: { remindedOn: today } });
  await notifyUser(db, resolved.spouseId, {
    type: ctx.notifyType,
    ...(ctx.sensitive
      ? { title: "A gentle reminder", body: "Open the app when you have a moment." }
      : {
          title: "Appreciation challenge",
          body: "Today's appreciation is waiting — tell your spouse one specific thing you noticed.",
        }),
    data: { route: `${routeBaseOf(ctx, resolved)}/lesson/${lesson.id}` },
  });
}
