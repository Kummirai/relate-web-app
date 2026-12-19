/**
 * Structural checks for the Surge Club Launch Pad config, run before the seed is
 * generated. The club skill engine reads the config at run time and fails quietly
 * — a bad listId renders an empty row on the card, a completion rule pointing at a
 * missing step leaves the lesson locked forever — so the shape is checked here.
 *
 *   node --experimental-strip-types scripts/check-surge-launch-pad.mjs
 */

const { LAUNCH_PAD_CONFIG: cfg } = await import(
  "../../mobile_app/src/constants/launch-pad-course.ts"
);

const errors = [];
const fail = (message) => errors.push(message);

const lists = cfg.lists ?? {};
const lessons = cfg.lessons ?? [];

if (cfg.skill !== "surge_launch_pad") fail(`skill is ${cfg.skill}`);
if (cfg.club !== "surge") fail(`club is ${cfg.club}`);
if (cfg.sensitive !== true) fail("sensitive must be true: every question is skippable");
if (!cfg.displayName) fail("displayName missing");
if (!cfg.timerMinutes) fail("timerMinutes missing");

for (const key of ["message", "contacts", "urgent"]) {
  if (!cfg.help?.[key]) fail(`help.${key} missing`);
}
if ((cfg.help?.contacts ?? []).some((c) => !c.label || !c.detail)) {
  fail("every help contact needs a label and a detail");
}

/* The unlock model: lesson.month gates availability, March to November. */
const months = lessons.map((l) => Number(l.month));
if (lessons.length !== 9) fail(`expected 9 lessons, found ${lessons.length}`);
months.forEach((month, index) => {
  if (month !== index + 3) fail(`lesson ${index + 1} has month ${month}, expected ${index + 3}`);
  if (Number(lessons[index].order) !== index + 1) fail(`lesson ${index + 1} has a bad order`);
  if (lessons[index].status !== "published") fail(`lesson ${index + 1} is not published`);
});
if (new Set(lessons.map((l) => l.id)).size !== lessons.length) fail("duplicate lesson ids");

const listRefs = new Set();
for (const lesson of lessons) {
  const steps = lesson.steps ?? [];
  const byId = new Map();
  for (const step of steps) {
    if (byId.has(step.id)) fail(`${lesson.id}: duplicate step ${step.id}`);
    byId.set(step.id, step);
  }
  if (!byId.has("reading")) fail(`${lesson.id}: no reading step`);
  if (!byId.has("card")) fail(`${lesson.id}: no card step`);
  if (!byId.has("task")) fail(`${lesson.id}: no task step`);
  if (!byId.has("check")) fail(`${lesson.id}: no monthlyCheck step`);
  if (byId.get("reading")?.kind !== "reading") fail(`${lesson.id}: reading step has the wrong kind`);
  if (byId.get("card")?.kind !== "card") fail(`${lesson.id}: card step has the wrong kind`);
  if (!lesson.reading?.blocks?.length) fail(`${lesson.id}: reading has no blocks`);
  if (!lesson.task?.title || !lesson.task?.instruction) fail(`${lesson.id}: task text missing`);
  if (!(lesson.outputs ?? []).length) fail(`${lesson.id}: outputs missing`);
  if (!(lesson.sources ?? []).length) fail(`${lesson.id}: sources missing`);
  if ((lesson.sources ?? []).some((s) => !s.reference || !s.text || !s.url)) {
    fail(`${lesson.id}: a source is missing reference, text or url`);
  }
  if ((lesson.monthlyCheck?.questions ?? []).length < 2) {
    fail(`${lesson.id}: the monthly check needs at least two questions`);
  }

  for (const step of steps) {
    for (const q of step.questions ?? []) {
      if (!q.id || !q.text || !q.kind) fail(`${lesson.id}/${step.id}: question ${q.id} is incomplete`);
      if (q.listId) {
        listRefs.add(q.listId);
        if (!lists[q.listId]) fail(`${lesson.id}/${step.id}/${q.id}: unknown listId ${q.listId}`);
        else if (q.max && q.max > lists[q.listId].length) {
          fail(`${lesson.id}/${step.id}/${q.id}: max ${q.max} exceeds list ${q.listId}`);
        }
      }
      if (q.kind === "rating" && (!q.minRating || !q.maxRating)) {
        fail(`${lesson.id}/${step.id}/${q.id}: rating needs minRating and maxRating`);
      }
      if (q.kind === "text" && !q.maxLength) fail(`${lesson.id}/${step.id}/${q.id}: text needs maxLength`);
      if (!q.skippable) fail(`${lesson.id}/${step.id}/${q.id}: not skippable`);
    }

    if (step.kind === "sort") {
      const source = byId.get(step.sourceStepId);
      if (!source) fail(`${lesson.id}/${step.id}: sort sourceStepId ${step.sourceStepId} not in this lesson`);
      else {
        if (steps.findIndex((s) => s.id === step.sourceStepId) >= steps.findIndex((s) => s.id === step.id)) {
          fail(`${lesson.id}/${step.id}: sort source must come before the sort`);
        }
        const question = (source.questions ?? []).find((q) => q.id === step.sourceQuestionId);
        if (!question) fail(`${lesson.id}/${step.id}: sort sourceQuestionId ${step.sourceQuestionId} not found`);
        else if (!question.max) fail(`${lesson.id}/${step.id}: sort source question is not a multi-pick`);
      }
      if (!(step.groups ?? []).length) fail(`${lesson.id}/${step.id}: sort has no groups`);
      if (!step.maxItems) fail(`${lesson.id}/${step.id}: sort has no maxItems`);
    }

    for (const field of step.fields ?? []) {
      listRefs.add(field.listId);
      if (!lists[field.listId]) {
        fail(`${lesson.id}/${step.id}: unknown listId ${field.listId} on field ${field.id}`);
      }
    }
    if (step.kind === "sentenceBuilder") {
      if (step.situationStepId) fail(`${lesson.id}/${step.id}: solo skills must not use situationStepId`);
      for (const token of step.template?.match(/\{(\w+)\}/g) ?? []) {
        const id = token.slice(1, -1);
        if (!(step.fields ?? []).some((f) => f.id === id)) {
          fail(`${lesson.id}/${step.id}: template placeholder {${id}} has no field`);
        }
      }
    }
    if (step.responseListId) {
      listRefs.add(step.responseListId);
      if (!lists[step.responseListId]) {
        fail(`${lesson.id}/${step.id}: unknown responseListId ${step.responseListId}`);
      }
    }
  }

  for (const q of lesson.monthlyCheck?.questions ?? []) {
    if (!q.id || !q.text || !q.kind) fail(`${lesson.id}: monthly check question ${q.id} is incomplete`);
    if (q.listId && !lists[q.listId]) fail(`${lesson.id}: monthly check uses unknown list ${q.listId}`);
    if (q.kind === "rating" && (!q.minRating || !q.maxRating)) {
      fail(`${lesson.id}: monthly check rating ${q.id} needs minRating and maxRating`);
    }
    if (!q.skippable) fail(`${lesson.id}: monthly check question ${q.id} is not skippable`);
  }

  /* engine: club_skill_gated — each bucket needs the matching step kind */
  const buckets = {
    choiceSteps: "privateChoice",
    scenarios: "scenario",
    reviews: "review",
    exercises: "exercise",
    balancers: "thoughtBalancer",
    agreements: "agreement",
    sorts: "sort",
    builders: "sentenceBuilder",
    exchanges: "textExchange",
  };
  const completion = lesson.completion ?? {};
  for (const [bucket, kind] of Object.entries(buckets)) {
    for (const stepId of completion[bucket] ?? []) {
      const step = byId.get(stepId);
      if (!step) fail(`${lesson.id}: completion.${bucket} names missing step ${stepId}`);
      else if (step.kind !== kind) fail(`${lesson.id}: completion.${bucket} step ${stepId} is ${step.kind}, not ${kind}`);
    }
  }
  for (const step of steps) {
    const gated = Object.values(completion).flat().includes(step.id);
    if (gated && ["trend", "reflection", "monthlyCheck", "reading"].includes(step.kind)) {
      fail(`${lesson.id}: ${step.id} is passive and cannot gate completion`);
    }
    if (!gated && !["reading", "card", "task", "monthlyCheck", "sentenceBuilder", "dailyChallenge"].includes(step.kind)) {
      fail(`${lesson.id}: ${step.id} (${step.kind}) is neither gated nor a passive step`);
    }
  }

  for (const section of lesson.cardSections ?? []) {
    const step = byId.get(section.stepId);
    if (!step) fail(`${lesson.id}: cardSections stepId ${section.stepId} not found`);
    else if (!["privateChoice", "agreement", "sort"].includes(step.kind)) {
      fail(`${lesson.id}: cardSections step ${section.stepId} is ${step.kind}, which the card cannot render`);
    }
    if (!section.title) fail(`${lesson.id}: a card section has no title`);
    for (const qid of section.questions ?? []) {
      if (!(step?.questions ?? []).some((q) => q.id === qid)) {
        fail(`${lesson.id}: cardSections ${section.stepId} names unknown question ${qid}`);
      }
    }
  }
}

for (const id of Object.keys(lists)) {
  if (!listRefs.has(id)) fail(`list ${id} is never referenced`);
  if (!lists[id].length) fail(`list ${id} is empty`);
  if (new Set(lists[id].map((o) => o.id)).size !== lists[id].length) fail(`list ${id} has duplicate option ids`);
  if (lists[id].some((o) => !o.label)) fail(`list ${id} has an option with no label`);
}

/* engine: club_skill_overview reads cfg.nudge.checks[].{lessonId,stepId,questionId} */
const nudge = cfg.nudge ?? {};
if (!nudge.message) fail("nudge.message missing");
if (!nudge.minRating) fail("nudge.minRating missing");
for (const check of nudge.checks ?? []) {
  const lesson = lessons.find((l) => l.id === check.lessonId);
  const step = lesson?.steps?.find((s) => s.id === check.stepId);
  /* A monthlyCheck step keeps its questions on the lesson, not on the step. */
  const questions = step?.kind === "monthlyCheck" ? lesson?.monthlyCheck?.questions : step?.questions;
  const question = (questions ?? []).find((q) => q.id === check.questionId);
  if (!lesson) fail(`nudge check names unknown lesson ${check.lessonId}`);
  else if (!step) fail(`nudge check names unknown step ${check.stepId} in ${lesson.id}`);
  else if (!question) fail(`nudge check names unknown question ${check.questionId} in ${lesson.id}/${check.stepId}`);
  else if (question.kind !== "rating") fail(`nudge check ${check.questionId} is not a rating`);
  else if ((question.maxRating ?? 0) < nudge.minRating) {
    fail(`nudge minRating ${nudge.minRating} is above ${check.lessonId} maxRating`);
  }
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}

const stepCount = lessons.reduce((n, l) => n + l.steps.length, 0);
console.log(
  `Launch Pad ok: ${lessons.length} lessons, ${stepCount} steps, ${Object.keys(lists).length} lists, ` +
    `${JSON.stringify(cfg).length} bytes of config`,
);
