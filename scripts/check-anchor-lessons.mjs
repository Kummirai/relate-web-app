/**
 * Structural check for the Anchor stress lessons: every list, source, step and
 * completion rule referenced by the content actually exists.
 * Run: node scripts/check-anchor-lessons.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const tmpDir = join(root, ".tmp-anchor-check");
const tmpFile = join(tmpDir, "content.ts");

const source = readFileSync(join(root, "lib/anchor-stress.ts"), "utf8");
const start = source.indexOf("export const ANCHOR_STRESS_SKILL");
if (start < 0) throw new Error("anchor-stress.ts layout changed");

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
  `${shim}\n${source.slice(start)}\nexport const __test = { config: ANCHOR_STRESS_CONFIG, nudge: ANCHOR_STRESS_NUDGE };\n`,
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

if (config.lessons.length !== 9) note(`expected 9 lessons, found ${config.lessons.length}`);
const months = config.lessons.map((lesson) => lesson.month);
if (months.join(",") !== "3,4,5,6,7,8,9,10,11") note(`unexpected calendar: ${months.join(",")}`);

const completionKinds = {
  choiceSteps: ["privateChoice"],
  agreements: ["agreement"],
  sorts: ["sort"],
  balancers: ["thoughtBalancer"],
  reviews: ["review"],
  exercises: ["exercise", "breathing"],
};

for (const lesson of config.lessons) {
  const steps = lesson.steps || [];
  const stepIds = new Set();
  const checkList = (listId, label) => {
    if (!listId) return;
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

    if (step.kind === "privateChoice") {
      const seen = new Set();
      for (const question of step.questions) {
        if (seen.has(question.id)) note(`${where}: duplicate question ${question.id}`);
        seen.add(question.id);
        checkList(question.listId, `${where}/${question.id}`);
        checkSize(question.listId, question.max, `${where}/${question.id}`);
        if (question.kind === "text") note(`${where}: typed answer in a sensitive skill`);
        if (question.kind === "choice" && !question.skippable) {
          note(`${where}: ${question.id} is not skippable`);
        }
        if (question.kind === "rating" && (!question.minRating || !question.maxRating)) {
          note(`${where}: ${question.id} rating bounds missing`);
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
    if (step.kind === "sort") {
      if (!step.groups?.length) note(`${where}: no groups`);
      for (const group of step.groups || []) {
        if (!group.id || !group.label) note(`${where}: bad group ${JSON.stringify(group)}`);
      }
      const sourceStep = steps.find((entry) => entry.id === step.sourceStepId);
      if (!sourceStep) note(`${where}: unknown sourceStepId ${step.sourceStepId}`);
      else if (step.sourceQuestionId && !sourceStep.questions?.some((q) => q.id === step.sourceQuestionId)) {
        note(`${where}: source question ${step.sourceQuestionId} missing`);
      }
    }
    if (step.kind === "thoughtBalancer") {
      for (const scenario of step.scenarios) {
        for (const key of ["thoughtListId", "balancedListId", "habitListId", "questionListId"]) {
          checkList(scenario[key], `${where}/${scenario.id}`);
        }
        if (!scenario.label) note(`${where}: scenario ${scenario.id} has no label`);
      }
    }
    if (step.kind === "reflection" && !step.items.includes(step.urgentItem)) {
      note(`${where}: urgentItem is not one of items`);
    }
    if (step.kind === "dailyChallenge" && !step.days) note(`${where}: challenge has no days`);
  }

  for (const question of lesson.monthlyCheck?.questions || []) {
    checkList(question.listId, `${lesson.id}/check/${question.id}`);
    checkSize(question.listId, question.max, `${lesson.id}/check/${question.id}`);
    if (question.kind === "text") note(`${lesson.id}: typed monthly check`);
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
  if (lesson.completion?.card && !steps.some((step) => step.kind === "card")) {
    note(`${lesson.id}: completion requires the card but no card step exists`);
  }
  if (!steps.some((step) => step.kind === "card")) note(`${lesson.id}: no card step`);
  if (!lesson.task) note(`${lesson.id}: no real-life task`);
  if (!lesson.reading?.blocks?.length) note(`${lesson.id}: no reading`);
  if (!lesson.sourceIds?.length) note(`${lesson.id}: no sources`);

  for (const section of lesson.cardSections || []) {
    const step = steps.find((entry) => entry.id === section.stepId);
    if (!step) {
      note(`${lesson.id}: card section for missing step ${section.stepId}`);
      continue;
    }
    if (!["privateChoice", "agreement", "sort"].includes(step.kind)) {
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
      if (!config.lessons.some((entry) => entry.id === id)) {
        note(`${lesson.id}: trend summaryLessons references ${id}`);
      }
    }
  }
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
}

const agreeFields = new Set(
  config.lessons.flatMap((lesson) =>
    (lesson.steps || []).flatMap((step) => (step.kind === "agreement" ? step.fields.map((f) => f.id) : [])),
  ),
);
if (!agreeFields.has("checkin")) {
  note('cardAgreed looks for shared.checkin, but no agreement field is named "checkin"');
}
const summaries = config.lessons.filter((lesson) => lesson.summary).map((lesson) => lesson.summary);
if (summaries.length !== 2) note(`expected 2 summaries, found ${summaries.length}`);

if (errors.length) {
  console.log(`FAIL (${errors.length})`);
  for (const error of errors) console.log(` - ${error}`);
  process.exitCode = 1;
} else {
  const stepCount = config.lessons.reduce(
    (total, lesson) => total + (lesson.steps || []).length,
    0,
  );
  console.log(
    `OK · ${config.lessons.length} lessons · ${stepCount} steps · ${listIds.size} lists · ${nudge.checks.length} nudge checks`,
  );
}
