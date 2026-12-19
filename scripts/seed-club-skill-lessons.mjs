/**
 * Emits the Supabase seed for the club skill lesson engine: the Pulse/Prime
 * stress and networking configs (owned by the legacy backend libs) and the
 * Smart Saver course (owned by the mobile bundle) as one SQL file of upserts,
 * plus the Spark couple trio as a second file.
 *
 * Run from the backend repo. The lib imports are extensionless and use the
 * "@/..." alias, so Node needs a resolver hook and any MONGODB_URI (nothing is
 * read from the database — the configs and the source registry are static):
 *   MONGODB_URI=mongodb://127.0.0.1:27017/relate \
 *   node --experimental-strip-types --import <hook> scripts/seed-club-skill-lessons.mjs
 * Output: ../mobile_app/supabase/migrations/20260412_club_skill_lessons_content.sql
 * and .../20260448_spark_couple_skill_content.sql — review before applying.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const OUT = resolve("../mobile_app/supabase/migrations/20260412_club_skill_lessons_content.sql");
const OUT_SPARK = resolve("../mobile_app/supabase/migrations/20260448_spark_couple_skill_content.sql");

const { PULSE_STRESS_CONFIG, PULSE_STRESS_NUDGE } = await import("../lib/pulse-stress.ts");
const { PULSE_NETWORK_CONFIG, PULSE_NETWORK_NUDGE } = await import("../lib/pulse-network.ts");
const { COMMUNICATION_CONFIG } = await import("../lib/communication.ts");
const { INTIMACY_CONFIG } = await import("../lib/intimacy.ts");
const { STRESS_CONFIG, STRESS_NUDGE } = await import("../lib/stress.ts");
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

if (missingSources.size) {
  console.warn(`WARNING unresolved source ids (only in Mongo): ${[...missingSources].join(", ")}`);
}

/* ------------------------------------------------------------------ */
/* Spark couple trio                                                   */
/* ------------------------------------------------------------------ */

/**
 * The card each couple finishes agreeing at the end of the season, described for
 * `club_skill_card_view`/`club_skill_card_act` (20260447) instead of written in
 * SQL per skill. "ack" is each person's own pick the other acknowledges, "agree"
 * is one shared pick both agree to, "list" is a short list of their own, and
 * "derived" blocks are read out of the lesson answers rather than edited.
 * The keys, lists and maxima are the ones the old couple card routes validated,
 * and the notification texts are theirs too.
 */
const SPARK_CARDS = {
  spark_communication: {
    cardRoute: "/spark/communication/card",
    notifyType: "spark_communication",
    slots: [
      { key: "please", kind: "ack", list: "pleaseStatements", label: "What I ask of you" },
      { key: "bestTime", kind: "agree", list: "bestTimes", label: "The best time to talk" },
    ],
    derived: [
      { key: "profile", mode: "profile", lesson: "comm-1", step: "choices" },
      { key: "heardWhen", mode: "labels", lesson: "comm-2", step: "ratings", question: "heard_when" },
    ],
    notify: {
      set: { title: "Your spouse saved a request on your card", body: "Open your Communication Card to see it." },
      ack: { title: "Your spouse acknowledged your request", body: "They have seen what you asked for." },
      propose: { title: "Your spouse picked a best time to talk", body: "Open your card to agree the time." },
      agreed: { title: "Your Communication Card is complete", body: "You both agreed what you need and when to talk." },
    },
  },
  spark_intimacy: {
    cardRoute: "/spark/connection/card",
    notifyType: "spark_connection",
    slots: [
      {
        key: "closest",
        kind: "list",
        list: "closestWhen",
        max: 3,
        label: "I feel closest to you when",
        seed: { lesson: "int-1", step: "choices", question: "closest" },
      },
      { key: "area", kind: "agree", list: "connectionAreas", label: "The area we will strengthen" },
      { key: "habit", kind: "agree", list: "connectionHabits", label: "The habit we will try" },
    ],
    notify: {
      propose: { title: "Something is waiting for you", body: "Open the app to continue." },
      agree: { title: "Something is waiting for you", body: "Open the app to continue." },
      agreed: { title: "Your Connection Card is complete", body: "You both agreed what to work on." },
    },
  },
};

const sparkRows = [
  ["spark", "spark_communication", withSources({
    ...COMMUNICATION_CONFIG, skill: "spark_communication", club: "spark", card: SPARK_CARDS.spark_communication,
  })],
  ["spark", "spark_intimacy", withSources({
    ...INTIMACY_CONFIG, skill: "spark_intimacy", club: "spark", card: SPARK_CARDS.spark_intimacy,
  })],
  // The Stress card is only read off the lesson answers, which is what the
  // engine's own card sections already do, so it declares no card of its own.
  // Its nudge is the old rule, now carried as data for club_skill_overview.
  ["spark", "spark_stress", withSources({ ...STRESS_CONFIG, skill: "spark_stress", club: "spark", nudge: STRESS_NUDGE })],
];

function describe(rows) {
  return rows.map(([club, skill, cfg]) => {
    const lessons = cfg.lessons ?? [];
    const steps = lessons.reduce((n, l) => n + (l.steps?.length ?? l.screens?.length ?? 0), 0);
    return `${club}/${skill}: ${lessons.length} lessons, ${steps} steps`;
  });
}

function render(header, rows) {
  let sql = header;
  for (const [club, skill, cfg] of rows) {
    const tag = `cfg_${club}_${skill}`;
    const body = JSON.stringify(cfg);
    if (body.includes(`$${tag}$`)) throw new Error(`dollar-quote collision in ${club}/${skill}`);
    sql += `\ninsert into public.club_skill_config (club, skill, config, updated_at)
values ('${club}', '${skill}', \$${tag}$${body}\$${tag}$::jsonb, now())
on conflict (club, skill) do update set config = excluded.config, updated_at = now();
`;
  }
  return sql;
}

const rows = [
  ["pulse", "pulse_stress", withSources({ ...PULSE_STRESS_CONFIG, nudge: PULSE_STRESS_NUDGE })],
  ["prime", "pulse_stress", withSources({ ...PULSE_STRESS_CONFIG, skill: "pulse_stress", nudge: PULSE_STRESS_NUDGE })],
  ["pulse", "pulse_network", withSources({ ...PULSE_NETWORK_CONFIG, nudge: PULSE_NETWORK_NUDGE ?? null })],
  ["prime", "pulse_network", withSources({ ...PULSE_NETWORK_CONFIG, skill: "pulse_network", nudge: PULSE_NETWORK_NUDGE ?? null })],
  ["pulse", "smart_saver", smartSaverConfig("pulse")],
  ["prime", "smart_saver", smartSaverConfig("prime")],
];

const pulseHeader = `-- Club skill lesson content, copied from backend/lib/pulse-stress.ts,
-- backend/lib/pulse-network.ts and mobile_app/src/constants/smart-saver-course.ts
-- by backend/scripts/seed-club-skill-lessons.mjs. Regenerate rather than hand-edit:
-- a lesson edit belongs in the source file, then re-run the script.
--
-- Prime works its own pairs but reads the same lesson text, so it gets its own
-- row instead of the app asking twice with a club param.
`;

const sparkHeader = `-- Spark's couple programme runs on the club skill engine (20260412, extended by
-- 20260447). Lesson text is copied from backend/lib/communication.ts,
-- backend/lib/intimacy.ts and backend/lib/stress.ts by
-- backend/scripts/seed-club-skill-lessons.mjs. Regenerate rather than hand-edit:
-- a lesson edit belongs in the source file, then re-run the script.
--
-- The skill ids carry the club because the engine keys a config by both, and the
-- "card" blocks describe each couple card in data rather than in SQL, which is
-- what lets one pair of functions serve all three.
`;

writeFileSync(OUT, render(pulseHeader, rows), "utf-8");
writeFileSync(OUT_SPARK, render(sparkHeader, sparkRows), "utf-8");
console.log([...describe(rows), ...describe(sparkRows)].join("\n"));
console.log(`wrote ${OUT}`);
console.log(`wrote ${OUT_SPARK}`);
