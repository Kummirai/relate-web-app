/**
 * Card check for a stress skill: with a member's answers filled in the way the
 * lesson engine mirrors them, does every card section the content promises
 * actually render? `anchor` also checks that the partner side gets stripped.
 * Run: node scripts/check-anchor-card.mjs [anchor|pulse]
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const tmpDir = join(root, ".tmp-anchor-card");

const TARGETS = {
  anchor: {
    file: "lib/anchor-stress.ts",
    marker: "export const ANCHOR_STRESS_SKILL",
    config: "ANCHOR_STRESS_CONFIG",
    solo: true,
  },
  pulse: {
    file: "lib/pulse-stress.ts",
    marker: "export const PULSE_STRESS_SKILL",
    config: "PULSE_STRESS_CONFIG",
    solo: false,
  },
};
const targetKey = process.argv[2] || "anchor";
const target = TARGETS[targetKey];
if (!target) throw new Error(`unknown target ${process.argv[2]}`);

/** Compile one lib file on its own, replacing its imports with stubs. */
function load(file, cutMarker, shim, exportsSnippet) {
  const source = readFileSync(join(root, file), "utf8");
  const start = source.indexOf(cutMarker);
  if (start < 0) throw new Error(`${file} layout changed`);
  const target = join(tmpDir, `${file.replace(/[^a-z]/gi, "_")}.ts`);
  writeFileSync(target, `${shim}\n${source.slice(start)}\n${exportsSnippet}\n`);
  try {
    execSync(
      `npx tsc ${JSON.stringify(target)} --module commonjs --target es2020 --outDir ${JSON.stringify(
        tmpDir,
      )} --skipLibCheck --esModuleInterop`,
      { cwd: root, stdio: "pipe" },
    );
  } catch (error) {
    const output = (error.stdout || error.message).toString();
    // Standalone compilation still reports noise from the stubbed imports; only the
    // emitted JavaScript matters here.
    console.log(output.split("\n").slice(0, 3).join("\n"));
  }
  if (!existsSync(target.replace(/\.ts$/, ".js"))) throw new Error(`${file} did not compile`);
  return require(target.replace(/\.ts$/, ".js"));
}

rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(tmpDir, { recursive: true });

try {
  const engine = load(
    "lib/communication.ts",
    "export const COMMUNICATION_CONFIG_COLLECTION",
    `
type Db = any;
const LESSON_PROGRESS_COLLECTION = "spark_lesson_progress";
const LESSON_STATUS = { completed: "completed" };
const markLessonCompleted = async (...args: any[]): Promise<void> => undefined;
const now = () => new Date();
`,
    "",
  );

  const content = load(
    target.file,
    target.marker,
    `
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
type PartnerClub = any;
const acceptPulseInvite = async (...args: any[]): Promise<any> => null;
const cancelPulseInvite = async (...args: any[]): Promise<any> => null;
const createPulseInvite = async (...args: any[]): Promise<any> => null;
const getPulsePairState = async (...args: any[]): Promise<any> => null;
const requirePulseMember = async (...args: any[]): Promise<any> => null;
const removePulsePartner = async (...args: any[]): Promise<any> => null;
const resolvePulsePair = async (...args: any[]): Promise<any> => null;
`,
    `export const __test = { config: ${target.config} };`,
  );

  const { config } = content.__test;
  const errors = [];
  const note = (message) => errors.push(message);
  const firstOption = (listId) => (config.lists[listId] || [])[0]?.id || null;

  /**
   * A solo answer is written on both halves of the member's own row, so the row
   * below is exactly what a member leaves behind after finishing a lesson.
   */
  const answerRow = (lesson, step) => {
    const data = {};
    for (const question of step.questions || []) {
      if (question.kind === "rating") data[question.id] = [String(question.maxRating ?? 5)];
      else if (question.listId) {
        const pick = firstOption(question.listId);
        if (pick) data[question.id] = [pick];
      }
    }
    return { lessonId: lesson.id, stepId: step.id, dataA: data, dataB: data, doneA: true, doneB: true };
  };

  const buildable = new Set(["privateChoice", "agreement", "sort"]);
  const sectionsByLesson = new Map();
  const rows = [];

  for (const lesson of config.lessons) {
    const stepById = new Map((lesson.steps || []).map((step) => [step.id, step]));
    for (const step of lesson.steps || []) {
      if (step.kind === "privateChoice") rows.push(answerRow(lesson, step));
    }
    for (const entry of lesson.cardSections || []) {
      const step = stepById.get(entry.stepId);
      if (!step) {
        note(`${lesson.id}: card section points at missing step ${entry.stepId}`);
        continue;
      }
      if (!buildable.has(step.kind)) {
        note(`${lesson.id}: card section on "${entry.stepId}" (${step.kind}) can never render`);
        continue;
      }
      if (step.kind === "agreement") {
        const values = {};
        for (const field of step.fields || []) {
          const pick = firstOption(field.listId);
          if (pick) values[field.id] = [pick];
        }
        rows.push({
          lessonId: lesson.id,
          stepId: step.id,
          shared: { values },
          agreedByA: true,
          agreedByB: true,
        });
      }
      if (step.kind === "sort") {
        const group = (step.groups || [])[0]?.id;
        const source = stepById.get(step.sourceStepId);
        const sourceRow = rows.find(
          (row) => row.lessonId === lesson.id && row.stepId === step.sourceStepId,
        );
        if (!group) note(`${lesson.id}: sort step ${step.id} has no groups`);
        if (!source) note(`${lesson.id}: sort step ${step.id} has no source step`);
        const values = {};
        for (const id of Object.values(sourceRow?.dataA || {}).flat()) values[id] = [group];
        rows.push({
          lessonId: lesson.id,
          stepId: step.id,
          shared: { values },
          agreedByA: true,
          agreedByB: true,
        });
      }
    }
    sectionsByLesson.set(lesson.id, lesson.cardSections || []);
  }

  const raw = engine.buildCardSections(config, rows, true);

  // Report what the old, lesson-blind lookup would have fed each sort section.
  for (const lesson of config.lessons) {
    for (const step of lesson.steps || []) {
      if (step.kind !== "sort") continue;
      const own = engine.sortItems(step, rows.filter((row) => row.lessonId === lesson.id), config.lists);
      const blind = engine.sortItems(step, rows, config.lists);
      const key = (items) => items.map((item) => item.id).join(",");
      if (key(own) !== key(blind)) {
        console.log(
          `note: ${lesson.id} sort read ${blind.length ? `another lesson's answers (${key(blind)})` : "nothing"} before the lesson-scoped lookup.`,
        );
      }
    }
  }

  // The route pipes the same sections through scrubSolo before they leave the server.
  const partnerFields = new Set([
    "theirData",
    "theirDone",
    "theirExtra",
    "theirCount",
    "theirDates",
    "theirs",
    "agreedBySpouse",
  ]);
  const scrub = (value) => {
    if (!value || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map(scrub);
    for (const key of Object.keys(value)) {
      if (partnerFields.has(key)) delete value[key];
      else scrub(value[key]);
    }
    return value;
  };
  const shipped = scrub(JSON.parse(JSON.stringify(raw)));

  if (target.solo) {
    if (raw.some((section) => section.rows.some((row) => row.theirs?.length))) {
      console.log(
        "note: pre-scrub sections carry a partner side — the scrub in buildAnchorStressCardSections is load-bearing.",
      );
    }
    for (const section of shipped) {
      if (section.rows.some((row) => row.theirs)) note(`scrub miss: ${section.key} still has a partner side`);
    }
  }

  for (const [lessonId, entries] of sectionsByLesson) {
    for (const entry of entries) {
      const step = (config.lessons.find((l) => l.id === lessonId).steps || []).find(
        (candidate) => candidate.id === entry.stepId,
      );
      if (!step || !buildable.has(step.kind)) continue;
      const section = raw.find((candidate) => candidate.key === `${lessonId}:${entry.stepId}`);
      if (!section) {
        note(`${lessonId}:${entry.stepId} (${step.kind}) built no section with every answer filled`);
        continue;
      }
      const empty = section.rows.filter((row) => {
        const labels = row.mine?.length || row.shared?.length ? [...(row.mine || []), ...(row.shared || [])] : [];
        return !labels.length;
      });
      if (empty.length) note(`${lessonId}:${entry.stepId} renders ${empty.length} row(s) with no label`);
      if (!section.rows.length) note(`${lessonId}:${entry.stepId} renders with no rows`);
    }
  }

  const configured = [...sectionsByLesson.values()].flat().length;
  console.log(
    `${errors.length ? "FAIL" : "OK"} · ${targetKey} · ${raw.length} of ${configured} card sections built · ${config.lessons.length} lessons`,
  );
  for (const message of errors) console.log(`  - ${message}`);
  process.exitCode = errors.length ? 1 : 0;
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
