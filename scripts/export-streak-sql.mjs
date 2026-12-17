/**
 * Mongo → Supabase SQL for the streak, activity and study-progress port
 * (mobile_app/supabase/migrations/20260414_activity_streaks_progress.sql).
 *
 *   node --env-file=.env.local scripts/export-streak-sql.mjs --private > "$TEMP/relate-streaks.sql"
 *
 * Everything here is member data: which days someone prayed, what they did in
 * the community, how far they got in a course. So there is no --catalogue mode —
 * the output goes to a file outside the repos, is applied once with
 * `supabase db query --linked -f <file>`, and is never committed.
 *
 * Idempotent by construction: every row keeps the id it has in Mongo, so a
 * second run is a no-op instead of a duplicate.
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

function jsonObj(value) {
  return lit(JSON.stringify(value && typeof value === "object" && !Array.isArray(value) ? value : {}));
}

const DAY_KEY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

/** The phone's own map, minus anything that is not a day of flags. */
function cleanDays(value) {
  const src = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const out = {};
  for (const [key, day] of Object.entries(src)) {
    if (DAY_KEY.test(key) && day && typeof day === "object" && !Array.isArray(day)) out[key] = day;
  }
  return out;
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

/**
 * The activity table is keyed by uuid, Mongo by ObjectId. An ObjectId's 24 hex
 * characters padded to 32 is a perfectly good uuid and, more usefully, the same
 * one every time, which is what makes `on conflict do nothing` work.
 */
function uuidOf(value) {
  const raw = typeof value === "object" && value && typeof value.toString === "function"
    ? value.toString()
    : String(value ?? "");
  if (/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(raw)) {
    return lit(raw.replace(/-/g, ""));
  }
  if (/^[0-9a-f]{24}$/i.test(raw)) return lit(`${raw}00000000`);
  return "gen_random_uuid()";
}

const { db, close } = await connect();
const lines = [];
const counts = {};

lines.push(
  "-- Member streaks, activity and course progress, copied from MongoDB by",
  "-- scripts/export-streak-sql.mjs --private.",
  "-- Devotional history: apply with `supabase db query --linked -f`, never commit.",
  "",
);

// --- user_streaks -----------------------------------------------------------
{
  const rows = await db
    .collection("user_streaks")
    .find({ userId: { $exists: true, $nin: [null, ""] } })
    .sort({ userId: 1 })
    .toArray();
  counts.streaks = rows.length;
  if (rows.length) {
    lines.push(
      "insert into public.user_streaks (user_id, days, updated_at)",
      "values",
      rows
        .map((d) => `  (${lit(String(d.userId))}, ${jsonObj(cleanDays(d.streaks))}, ${iso(d.updatedAt)})`)
        .join(",\n"),
      "",
      "on conflict (user_id) do nothing;",
      "",
    );
  }
}

// --- user_study_progress ----------------------------------------------------
{
  const rows = await db
    .collection("user_study_progress")
    .find({ userId: { $exists: true, $nin: [null, ""] }, slug: { $exists: true, $nin: [null, ""] } })
    .sort({ createdAt: 1, _id: 1 })
    .toArray();
  counts.progress = rows.length;
  if (rows.length) {
    // One row per member and course; a duplicated slug keeps the later write.
    lines.push(
      "insert into public.user_study_progress",
      "  (user_id, slug, title, completed_lessons, total_lessons, started_at, updated_at)",
      "values",
      rows
        .map(
          (d) =>
            `  (${lit(String(d.userId))}, ${lit(String(d.slug))}, ${lit(String(d.title ?? "").slice(0, 200))},` +
            ` ${num(d.completedLessons)}, ${num(d.totalLessons)}, ${iso(d.startedAt ?? d.createdAt)}, ${iso(d.updatedAt)})`,
        )
        .join(",\n"),
      "",
      "on conflict (user_id, slug) do nothing;",
      "",
    );
  }
}

// --- user_activity ----------------------------------------------------------
{
  const rows = await db
    .collection("user_activity")
    .find({ userId: { $exists: true, $nin: [null, ""] }, type: { $exists: true, $nin: [null, ""] } })
    .sort({ createdAt: 1, _id: 1 })
    .toArray();
  counts.activity = rows.length;
  if (rows.length) {
    lines.push(
      "insert into public.user_activity",
      "  (id, user_id, actor_id, type, section, item_id, item_title, details, created_at)",
      "values",
      rows
        .map(
          (d) =>
            `  (${uuidOf(d._id)}, ${lit(String(d.userId))},` +
            ` ${d.actorId ? lit(String(d.actorId)) : "null"}, ${lit(String(d.type))},` +
            ` ${d.section ? lit(String(d.section)) : "null"}, ${d.itemId ? lit(String(d.itemId)) : "null"},` +
            ` ${d.itemTitle ? lit(String(d.itemTitle)) : "null"},` +
            ` ${d.details && typeof d.details === "object" ? lit(JSON.stringify(d.details)) : "null"},` +
            ` ${iso(d.createdAt)})`,
        )
        .join(",\n"),
      "",
      "on conflict (id) do nothing;",
      "",
    );
  }
}

console.log(lines.join("\n"));
console.error(
  `streak rows: ${counts.streaks}, study rows: ${counts.progress}, activity rows: ${counts.activity}`,
);

await close();
