/**
 * Mongo → Supabase SQL for the programming-portal progress port
 * (mobile_app/supabase/migrations/20260415_portal_progress.sql).
 *
 *   node --env-file=.env.local scripts/export-portal-sql.mjs --private > "$TEMP/relate-portal.sql"
 *
 * One document per student, and a student's document says what their instructor
 * signed off on — so this is member data. The output goes to a file outside the
 * repos, is applied once with `supabase db query --linked -f`, and is never
 * committed. Apply after the migration, because the rows price themselves
 * through `portal_xp()`.
 *
 * Idempotent by construction: `on conflict (user_id) do nothing` keeps a second
 * run a no-op instead of a duplicate.
 *
 * Reads only; nothing is written to Mongo.
 */
import { connect } from "./lib/mongo.mjs";

if (!process.argv.includes("--private")) {
  console.error("This export is member data: pass --private and write it to a file outside the repos.");
  process.exit(1);
}

/** Standard SQL string literal. Backslashes stay literal under standard_conforming_strings. */
function lit(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  if (value instanceof Date) return `'${value.toISOString()}'`;
  if (typeof value === "object") return lit(JSON.stringify(value));
  const text = String(value).replace(/\u0000/g, "");
  return `'${text.replace(/'/g, "''")}'`;
}

/** PostgREST/JSON clients want ISO strings; Mongo stored Dates. */
function iso(value) {
  if (!value) return "null";
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? "null" : `'${d.toISOString()}'::timestamptz`;
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

/** `"<year>:<id>"`, the key the approval RPC writes. Anything else was hand-made. */
const MS_KEY = /^[1-4]:[a-z0-9][a-z0-9_-]*$/i;
const DAY_KEY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

/** Approved milestones only, and only under a key the RPC itself would produce. */
function cleanMilestones(value) {
  const src = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const out = {};
  const dropped = [];
  for (const [key, on] of Object.entries(src)) {
    if (on && MS_KEY.test(key)) out[key] = true;
    else if (on) dropped.push(key);
  }
  return { out, dropped };
}

/**
 * Best score per quiz. `total` defaults to the portal's three questions when a
 * document forgot it, and the stored score is left alone otherwise — capping is
 * the derivation's job, so the raw answer stays visible.
 */
function cleanQuizzes(value) {
  const src = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const out = {};
  for (const [key, rec] of Object.entries(src)) {
    if (!rec || typeof rec !== "object" || Array.isArray(rec)) continue;
    const entry = { score: num(rec.score), total: num(rec.total) || 3, attempts: num(rec.attempts) };
    const at = rec.completedAt ?? rec.completed_at;
    if (at) {
      const d = at instanceof Date ? at : new Date(at);
      if (!Number.isNaN(d.getTime())) entry.completedAt = d.toISOString();
    }
    out[String(key)] = entry;
  }
  return out;
}

const { db, close } = await connect();
const lines = [];
const skipped = [];
let priced = 0;
let rows = 0;

lines.push(
  "-- Programming-portal progress, copied from MongoDB by",
  "-- scripts/export-portal-sql.mjs --private.",
  "-- Member data: apply with `supabase db query --linked -f`, never commit.",
  "",
);

{
  const found = await db
    .collection("programming_portal_progress")
    .find({ userId: { $exists: true, $nin: [null, ""] } })
    .sort({ userId: 1 })
    .toArray();

  const values = [];
  for (const d of found) {
    const uid = String(d.userId).trim();
    if (!uid) continue;
    const { out: milestones, dropped } = cleanMilestones(d.milestones);
    if (dropped.length) skipped.push(`${uid}: ${dropped.join(", ")}`);
    const quizzes = cleanQuizzes(d.quizzes);
    const badge = !!d.masterBadgeAwarded;
    const last = typeof d.streakLastActiveDate === "string" && DAY_KEY.test(d.streakLastActiveDate)
      ? lit(d.streakLastActiveDate)
      : "null";

    values.push(
      `  (${lit(uid)}, ${lit(JSON.stringify(milestones))}::jsonb, ${lit(JSON.stringify(quizzes))}::jsonb,` +
        ` ${lit(badge)}, ${iso(d.masterBadgeAwardedAt)},` +
        ` public.portal_xp(${lit(JSON.stringify(milestones))}::jsonb, ${lit(JSON.stringify(quizzes))}::jsonb, ${lit(badge)}),` +
        ` ${num(d.streakCurrent)}, ${num(d.streakLongest)}, ${last},` +
        ` ${iso(d.approvedAt)}, ${d.approvedBy ? lit(String(d.approvedBy)) : "null"},` +
        ` ${d.approvedByName ? lit(String(d.approvedByName)) : "null"},` +
        ` ${iso(d.createdAt)}, ${iso(d.updatedAt)})`,
    );
    rows += 1;

    const stored = num(d.xp);
    const derived =
      Object.keys(milestones).length * 50 +
      Object.values(quizzes).reduce((s, q) => s + Math.min(q.score, q.total) * 25, 0) +
      (badge ? 200 : 0);
    if (stored !== derived) {
      priced += 1;
      console.error(`xp for ${uid}: stored ${stored}, derived ${derived}`);
    }
  }

  if (values.length) {
    lines.push(
      "insert into public.portal_progress",
      "  (user_id, milestones, quizzes, master_badge_awarded, master_badge_awarded_at, xp,",
      "   streak_current, streak_longest, streak_last_active_date,",
      "   approved_at, approved_by, approved_by_name, created_at, updated_at)",
      "values",
      values.join(",\n"),
      "",
      "on conflict (user_id) do nothing;",
      "",
    );
  }
}

console.log(lines.join("\n"));
console.error(`portal rows: ${rows}, totals repriced: ${priced}`);
if (skipped.length) console.error(`keys that are not year:id: ${skipped.join(" | ")}`);

await close();
