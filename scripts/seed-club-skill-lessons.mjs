/**
 * Emits the Supabase seed for the club skill lesson engine: the Pulse/Prime
 * stress and networking configs (owned by the legacy backend libs) and the
 * Smart Saver course (owned by the mobile bundle) as one SQL file of upserts.
 *
 * Run from the backend repo. The lib imports are extensionless and use the
 * "@/..." alias, so Node needs a resolver hook and any MONGODB_URI (nothing is
 * read from the database — the configs and the source registry are static):
 *   MONGODB_URI=mongodb://127.0.0.1:27017/relate \
 *   node --experimental-strip-types --import <hook> scripts/seed-club-skill-lessons.mjs
 * Output: ../mobile_app/supabase/migrations/20260412_club_skill_lessons_content.sql
 * — review before applying.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const OUT = resolve("../mobile_app/supabase/migrations/20260412_club_skill_lessons_content.sql");

const { PULSE_STRESS_CONFIG, PULSE_STRESS_NUDGE } = await import("../lib/pulse-stress.ts");
const { PULSE_NETWORK_CONFIG, PULSE_NETWORK_NUDGE } = await import("../lib/pulse-network.ts");
const { DEFAULT_SOURCES } = await import("../lib/sources.ts");
const { COURSE_INTRO, COURSE_LESSONS, COURSE_SOURCES, lessonSources } = await import(
  "../../mobile_app/src/constants/smart-saver-course.ts"
);

/* backend/lib/sources.ts:649 (resolveSources) inlined, because the app reads the
   lesson out of Postgres and no longer has the Mongo registry at hand. */
const SOURCE_BY_ID = new Map(DEFAULT_SOURCES.map((doc) => [doc._id, doc]));
const missingSources = new Set();

function toSource(id) {
  const doc = SOURCE_BY_ID.get(id);
  if (!doc) {
    missingSources.add(id);
    return null;
  }
  return {
    id: doc._id,
    reference: doc.title,
    text: [doc.publisher, doc.year].filter(Boolean).join(" · "),
    translation: doc.translation || "",
    title: doc.title,
    publisher: doc.publisher,
    year: doc.year,
    url: doc.url,
    kind: doc.kind,
    verse: doc.verse,
    lastChecked: doc.lastChecked,
  };
}

function withSources(cfg) {
  return {
    ...cfg,
    lessons: (cfg.lessons ?? []).map((lesson) =>
      lesson.sources?.length || !lesson.sourceIds?.length
        ? lesson
        : { ...lesson, sources: lesson.sourceIds.map(toSource).filter(Boolean) },
    ),
  };
}

function smartSaverConfig(club) {
  return {
    skill: "smart_saver",
    club,
    displayName: "Smart Saver",
    selfPaced: true,
    intro: COURSE_INTRO,
    lessons: COURSE_LESSONS.map((l) => ({
      id: String(l.id),
      order: l.id,
      title: l.title,
      length: l.length,
      screens: l.screens,
      /* Resolved here rather than by id so the row is the whole lesson: the app
         can list a lesson's references without the LESSON_SOURCE_IDS table. */
      sources: lessonSources(l.id),
    })),
    sources: COURSE_SOURCES,
  };
}

const rows = [
  ["pulse", "pulse_stress", withSources({ ...PULSE_STRESS_CONFIG, nudge: PULSE_STRESS_NUDGE })],
  ["prime", "pulse_stress", withSources({ ...PULSE_STRESS_CONFIG, skill: "pulse_stress", nudge: PULSE_STRESS_NUDGE })],
  ["pulse", "pulse_network", withSources({ ...PULSE_NETWORK_CONFIG, nudge: PULSE_NETWORK_NUDGE ?? null })],
  ["prime", "pulse_network", withSources({ ...PULSE_NETWORK_CONFIG, skill: "pulse_network", nudge: PULSE_NETWORK_NUDGE ?? null })],
  ["pulse", "smart_saver", smartSaverConfig("pulse")],
  ["prime", "smart_saver", smartSaverConfig("prime")],
];

if (missingSources.size) {
  console.warn(`WARNING unresolved source ids (only in Mongo): ${[...missingSources].join(", ")}`);
}

const stats = rows.map(([club, skill, cfg]) => {
  const lessons = cfg.lessons ?? [];
  const steps = lessons.reduce((n, l) => n + (l.steps?.length ?? l.screens?.length ?? 0), 0);
  return `${club}/${skill}: ${lessons.length} lessons, ${steps} steps`;
});

let sql = `-- Club skill lesson content, copied from backend/lib/pulse-stress.ts,
-- backend/lib/pulse-network.ts and mobile_app/src/constants/smart-saver-course.ts
-- by backend/scripts/seed-club-skill-lessons.mjs. Regenerate rather than hand-edit:
-- a lesson edit belongs in the source file, then re-run the script.
--
-- Prime works its own pairs but reads the same lesson text, so it gets its own
-- row instead of the app asking twice with a club param.
`;

for (const [club, skill, cfg] of rows) {
  const tag = `cfg_${club}_${skill}`;
  const body = JSON.stringify(cfg);
  if (body.includes(`$${tag}$`)) throw new Error(`dollar-quote collision in ${club}/${skill}`);
  sql += `\ninsert into public.club_skill_config (club, skill, config, updated_at)
values ('${club}', '${skill}', \$${tag}$${body}\$${tag}$::jsonb, now())
on conflict (club, skill) do update set config = excluded.config, updated_at = now();
`;
}

writeFileSync(OUT, sql, "utf-8");
console.log(stats.join("\n"));
console.log(`wrote ${OUT} (${sql.length} bytes)`);
