/**
 * Structural check for the Anchor family-vision lessons: every list, source, step,
 * builder situation and completion rule referenced by the content actually exists.
 * Run: node scripts/check-anchor-vision.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const tmpDir = join(root, ".tmp-anchor-vision-check");
const tmpFile = join(tmpDir, "content.ts");

const source = readFileSync(join(root, "lib/anchor-vision.ts"), "utf8");
const start = source.indexOf("export const ANCHOR_VISION_SKILL");
if (start < 0) throw new Error("anchor-vision.ts layout changed");

// Stand the content up on its own: the imports are only used inside functions
// this check never calls.
const shim = `
type Db = any; type NextRequest = any; type CommConfig = any; type CommLesson = any;
type LessonStateDoc = any; type CardSection = any;
const LESSON_STATE_COLLECTION = "spark_lesson_state";
const SKILL_ARTIFACTS_COLLECTION = "spark_skill_artifacts";
const buildCardSections = (...args: any[]): any[] => [];
const scrubSolo = (value: any, _solo: boolean): any => value;
const currentSeasonKey = () => "2026";
const now = () => new Date();
const resolveUserDoc = async (...args: any[]): Promise<any> => null;
const ensureSourceDefaults = async (...args: any[]): Promise<void> => undefined;
const getLatestMembership = async (...args: any[]): Promise<any> => null;
const resolveSession = async (...args: any[]): Promise<any> => null;
const getDb = async (): Promise<any> => null;
const errorJson = (...args: any[]): any => null;
`;

rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(tmpDir, { recursive: true });
writeFileSync(
  tmpFile,
  `${shim}\n${source.slice(start)}\nexport const __test = { config: ANCHOR_VISION_CONFIG, nudge: ANCHOR_VISION_NUDGE, card: anchorVisionCardAgreed };\n`,
);

try {
  execSync(
    `npx tsc ${JSON.stringify(tmpFile)} --module commonjs --target es2020 --outDir ${JSON.stringify(
      tmpDir,
    )} --skipLibCheck --esModuleInterop`,
    { cwd: root, stdio: "pipe" },
  );
} catch (error) {
  console.log(error.stdout?.toString() || error.message);
}

const { config, nudge } = require(join(tmpDir, "content.js")).__test;
rmSync(tmpDir, { recursive: true, force: true });

const sourcesFile = readFileSync(join(root, "lib/sources.ts"), "utf8");
const knownSources = new Set(
  [...sourcesFile.matchAll(/(?:web|scripture)\(\s*"([^"]+)"/g)].map((match) => match[1]),
);

const errors = [];
const note = (message) => errors.push(message);
const listIds = new Set(Object.keys(config.lists));
const usedLists = new Set();

if (!config.sensitive) note("config should be sensitive: this skill holds money and family detail");
if (config.lessons.length !== 9) note(`expected 9 lessons, found ${config.lessons.length}`);
const months = config.lessons.map((lesson) => lesson.month);
if (months.join(",") !== "3,4,5,6,7,8,9,10,11") note(`unexpected calendar: ${months.join(",")}`);

/**
 * Everything is answerable as "Prefer not to answer now" except the two answers the
 * plan is computed from, matching how the other Anchor skill treats sensitive input.
 */
const PLAN_REQUIRED = new Set(["cost", "vision_statement"]);
/** Typed answers the curriculum caps, plus the money and name fields it leaves open. */
const TEXT_LIMITS = {
  home_feels: 200,
  children_will: 200,
  built: 200,
  future_note: 300,
  vision_statement: 300,
  outcome: 150,
  one_change: 150,
  cost: 12,
  when_text: 120,
  extra_amount: 12,
  expected_amount: 12,
  extra_earned: 12,
  mentor_name: 60,
};

const completionKinds = {
  choiceSteps: ["privateChoice"],
  agreements: ["agreement"],
  builders: ["sentenceBuilder"],
  sorts: ["sort"],
  balancers: ["thoughtBalancer"],
  reviews: ["review"],
  exercises: ["exercise", "breathing"],
  exchanges: ["textExchange"],
  scenarios: ["scenario"],
};

/**
 * Only builder situations resolve an option by scanning every list
 * (resolveBuilderSituations in lib/communication.ts), so ids must be unique across
 * the lists that can appear as situations. Other lists resolve per listId.
 */
const SITUATION_LISTS = ["obstacles", "paperworkItems"];
const idOwners = new Map();
for (const listId of SITUATION_LISTS) {
  for (const option of config.lists[listId] || []) {
    const seen = idOwners.get(option.id);
    if (seen) note(`situation id "${option.id}" repeats in ${seen} and ${listId}`);
    idOwners.set(option.id, listId);
  }
}
for (const [listId, options] of Object.entries(config.lists)) {
  for (const option of options) {
    if (!option.id || !option.label) note(`${listId}: option ${JSON.stringify(option)} needs an id and a label`);
  }
}

for (const lesson of config.lessons) {
  const steps = lesson.steps || [];
  const stepIds = new Set();
  const byId = new Map();
  const checkList = (listId, label) => {
    if (!listId) return;
    usedLists.add(listId);
    if (!listIds.has(listId)) note(`${label}: unknown list ${listId}`);
  };
  const checkSize = (listId, max, label) => {
    const list = config.lists[listId] || [];
    if (listId && !list.length) note(`${label}: empty list ${listId}`);
    if (max && max > list.length) note(`${label}: max ${max} > ${listId} (${list.length})`);
  };

  for (const step of steps) {
    const where = `${lesson.id}/${step.id}`;
    if (stepIds.has(step.id)) note(`${where}: duplicate step id`);
    stepIds.add(step.id);
    byId.set(step.id, step);

    if (step.kind === "privateChoice") {
      const seen = new Set();
      for (const question of step.questions) {
        if (seen.has(question.id)) note(`${where}: duplicate question ${question.id}`);
        seen.add(question.id);
        checkList(question.listId, `${where}/${question.id}`);
        checkSize(question.listId, question.max, `${where}/${question.id}`);
        if (question.kind === "text") {
          const cap = TEXT_LIMITS[question.id];
          if (!cap) note(`${where}: typed answer ${question.id} has no documented limit`);
          else if (question.maxLength > cap) {
            note(`${where}: ${question.id} maxLength ${question.maxLength} exceeds ${cap}`);
          }
        }
        const skippable = question.skippable || PLAN_REQUIRED.has(question.id);
        if (!skippable) {
          note(`${where}: ${question.id} is a required answer in a sensitive skill`);
        }
        if (question.kind === "rating" && (!question.minRating || !question.maxRating)) {
          note(`${where}: ${question.id} rating bounds missing`);
        }
        if (question.kind === "rating" && !question.skippable) {
          note(`${where}: ${question.id} rating is not skippable`);
        }
      }
    }
    if (step.kind === "agreement") {
      const seen = new Set();
      for (const field of step.fields) {
        if (seen.has(field.id)) note(`${where}: duplicate field ${field.id}`);
        seen.add(field.id);
        checkList(field.listId, `${where}/${field.id}`);
        checkSize(field.listId, field.max, `${where}/${field.id}`);
        if (!field.label) note(`${where}: field ${field.id} has no label`);
      }
    }
    if (step.kind === "sentenceBuilder") {
      const situation = step.situationStepId ? byId.get(step.situationStepId) : null;
      if (!situation) note(`${where}: situationStepId ${step.situationStepId} is not an earlier step`);
      else if (situation.kind !== "agreement") note(`${where}: situationStepId must be an agreement step`);
      if (step.freeText) note(`${where}: freeText is rejected while the skill is sensitive`);
      const placeholders = [...String(step.template || "").matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      for (const field of step.fields) {
        checkList(field.listId, `${where}/${field.id}`);
        if (!placeholders.includes(field.id)) note(`${where}: field ${field.id} is not in the template`);
      }
      for (const name of placeholders) {
        if (!step.fields.some((field) => field.id === name)) {
          note(`${where}: template placeholder {${name}} has no field`);
        }
      }
      if (!step.responseListId) note(`${where}: no responseListId, so the answers cannot be reviewed`);
      else checkList(step.responseListId, `${where}/responseListId`);
    }
    if (step.kind === "textExchange") note(`${where}: textExchange is rejected while the skill is sensitive`);
  }

  for (const question of lesson.monthlyCheck?.questions || []) {
    checkList(question.listId, `${lesson.id}/check/${question.id}`);
    checkSize(question.listId, question.max, `${lesson.id}/check/${question.id}`);
    if (question.kind === "text" && !question.skippable) {
      note(`${lesson.id}: typed monthly check ${question.id} is not skippable`);
    }
  }

  for (const [rule, kinds] of Object.entries(completionKinds)) {
    for (const id of lesson.completion?.[rule] || []) {
      const step = steps.find((entry) => entry.id === id);
      if (!step) {
        note(`${lesson.id}: completion ${rule} references missing step ${id}`);
        continue;
      }
      if (!kinds.includes(step.kind)) {
        note(`${lesson.id}: completion ${rule} "${id}" is a ${step.kind} step`);
      }
    }
  }
  if (!lesson.completion || !Object.keys(lesson.completion).length) {
    note(`${lesson.id}: no completion rule`);
  }
  const hasCard = steps.some((step) => step.kind === "card");
  if (!hasCard) note(`${lesson.id}: no card step`);
  if (lesson.completion?.card && !hasCard) {
    note(`${lesson.id}: completion requires the card but no card step exists`);
  }
  if (hasCard && !lesson.completion?.card) {
    note(`${lesson.id}: card step exists but completion does not require it`);
  }
  if (!lesson.task) note(`${lesson.id}: no real-life task`);
  if (!lesson.monthlyCheck?.questions?.length) note(`${lesson.id}: no monthly check`);
  if (!lesson.reading?.blocks?.length) note(`${lesson.id}: no reading`);
  if (!lesson.sourceIds?.length) note(`${lesson.id}: no sources`);
  if (!lesson.outputs?.length) note(`${lesson.id}: no outputs`);

  for (const section of lesson.cardSections || []) {
    const step = steps.find((entry) => entry.id === section.stepId);
    if (!step) {
      note(`${lesson.id}: card section for missing step ${section.stepId}`);
      continue;
    }
    if (!["privateChoice", "agreement", "sort", "sentenceBuilder"].includes(step.kind)) {
      note(`${lesson.id}: card section on unsupported ${step.kind} step ${section.stepId}`);
    }
    if (step.kind === "privateChoice") {
      const known = new Set(step.questions.map((question) => question.id));
      for (const id of section.questions || []) {
        if (!known.has(id)) note(`${lesson.id}: card question ${id} not in ${section.stepId}`);
      }
    }
  }

  for (const id of lesson.sourceIds || []) {
    if (!knownSources.has(id)) note(`${lesson.id}: unknown source id ${id}`);
  }
  for (const trend of steps.filter((step) => step.kind === "trend")) {
    for (const id of trend.summaryLessons || []) {
      const target = config.lessons.find((entry) => entry.id === id);
      if (!target) note(`${lesson.id}: trend summaryLessons references ${id}`);
      else if (target.order >= lesson.order) {
        note(`${lesson.id}: trend summarises ${id}, which is not an earlier lesson`);
      }
    }
  }
}

for (const listId of listIds) {
  if (!usedLists.has(listId)) note(`list ${listId} is defined but never referenced`);
}

const lessonById = new Map(config.lessons.map((lesson) => [lesson.id, lesson]));
for (const check of nudge.checks) {
  const lesson = lessonById.get(check.lessonId);
  if (!lesson) {
    note(`nudge: unknown lesson ${check.lessonId}`);
    continue;
  }
  if (!(lesson.steps || []).some((step) => step.id === check.stepId)) {
    note(`nudge: ${check.lessonId} has no step ${check.stepId}`);
  }
  const question = (lesson.monthlyCheck?.questions || []).find((entry) => entry.id === check.questionId);
  if (!question) note(`nudge: ${check.lessonId} check has no ${check.questionId}`);
  else if (question.kind !== "rating") note(`nudge: ${check.questionId} is not a rating`);
  else if (question.minRating >= nudge.minRating) {
    note(`nudge: ${check.questionId} can never reach minRating ${nudge.minRating}`);
  }
}
if (nudge.checks.length < 2) note("nudge needs at least two checks to fire on consecutive months");

/* The card gate has to be satisfiable from the steps that feed it. */
const individualAnswers = new Set(
  config.lessons.flatMap((lesson) =>
    (lesson.steps || []).flatMap((step) => {
      if (step.kind !== "privateChoice") return [];
      const sections = (lesson.cardSections || []).filter((section) => section.stepId === step.id);
      return sections.flatMap((section) =>
        section.questions?.length
          ? step.questions.filter((q) => section.questions.includes(q.id)).map((q) => q.id)
          : step.questions.map((q) => q.id),
      );
    }),
  ),
);
const agreedFields = new Set(
  config.lessons.flatMap((lesson) =>
    (lesson.steps || []).flatMap((step) => (step.kind === "agreement" ? step.fields.map((f) => f.id) : [])),
  ),
);
for (const field of ["vision_statement", "guiding_words"]) {
  if (!individualAnswers.has(field)) {
    note(`cardAgreed looks for individual.${field}, but no card section collects it`);
  }
}
if (!agreedFields.has("vision_kept")) {
  note('no agreement field named "vision_kept"');
}

const summaries = config.lessons.filter((lesson) => lesson.summary).map((lesson) => lesson.summary);
if (summaries.length !== 2) note(`expected 2 summaries, found ${summaries.length}`);
if (new Set(summaries).size !== 2) note("the two summary ids must differ");

if (errors.length) {
  console.log(`FAIL (${errors.length})`);
  for (const error of errors) console.log(` - ${error}`);
  process.exitCode = 1;
} else {
  const stepCount = config.lessons.reduce((total, lesson) => total + (lesson.steps || []).length, 0);
  const builders = config.lessons.reduce(
    (total, lesson) =>
      total + (lesson.steps || []).filter((step) => step.kind === "sentenceBuilder").length,
    0,
  );
  console.log(
    `OK · ${config.lessons.length} lessons · ${stepCount} steps · ${listIds.size} lists · ${builders} builders · ${nudge.checks.length} nudge checks`,
  );
}
