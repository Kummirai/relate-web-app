/**
 * Mongo → Supabase SQL for the appraisals port
 * (mobile_app/supabase/migrations/20260418_appraisals.sql).
 *
 *   node --env-file=.env.local scripts/export-appraisals-sql.mjs --private > "$TEMP/relate-appraisals.sql"
 *
 * Every row names a member and carries their review notes, so the output is
 * internal: write it to a file outside the repos, apply it once with
 * `supabase db query --linked -f`, and never commit it. Apply after the migration.
 *
 * Idempotent: each row keeps a uuid derived from its ObjectId, so a second run
 * collides on the primary key and does nothing instead of duplicating.
 *
 * The answers document is copied verbatim — the scorer is `lib/appraisals.ts` and
 * re-deriving a score here would put a second implementation of it in the repo.
 * What this script does is make the rows satisfy the column rules: a reviewed form
 * with no score is put back to "assigned" (its answers are kept, the member files it
 * again), and a score with no band gets the band the scorer's own thresholds give it.
 * Anything whose season cannot be placed on a period panel is left out and named.
 *
 * Reads only; nothing is written to Mongo.
 */
import { connect } from "./lib/mongo.mjs";

if (!process.argv.includes("--private")) {
  console.error("This export names members: pass --private and write it to a file outside the repos.");
  process.exit(1);
}

const TYPES = ["individual", "department"];
const STATUSES = ["assigned", "submitted", "approved", "rejected"];
const SEASONS = ["Autumn", "Winter", "Spring", "Summer"];
const BANDS = ["Excellent", "Strong", "Meets", "Developing", "Intervention"];

/** The bands `scoreAppraisal` hands back, for the rows that lost theirs. */
function bandFor(score) {
  if (score >= 90) return "Excellent";
  if (score >= 75) return "Strong";
  if (score >= 60) return "Meets";
  if (score >= 40) return "Developing";
  return "Intervention";
}

/** Standard SQL string literal. Backslashes stay literal under standard_conforming_strings. */
function lit(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  if (value instanceof Date) return `'${value.toISOString()}'`;
  if (typeof value === "object") return lit(JSON.stringify(value));
  // Postgres text rejects a NUL byte, and an answer typed on a phone can carry one.
  const text = String(value).replace(/\u0000/g, "");
  return `'${text.replace(/'/g, "''")}'`;
}

function iso(value) {
  if (!value) return "null";
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? "null" : `'${d.toISOString()}'::timestamptz`;
}

/**
 * Mongo keyed rows by ObjectId, Postgres by uuid. An ObjectId's 24 hex characters
 * padded to 32 is a valid uuid and, more usefully, the same one every time — which
 * is what makes `on conflict (id) do nothing` work.
 */
function uuidOf(value) {
  const raw = String(value ?? "");
  if (/^[0-9a-f]{24}$/i.test(raw)) return `${raw}00000000`;
  if (/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(raw)) {
    return raw.replace(/-/g, "");
  }
  return "";
}

/** A member key, in the form the RPCs store. Empty when the document has none. */
function memberKey(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  return /^[0-9a-f]{24}$/i.test(raw) ? raw.toLowerCase() : raw;
}

function text(value, max) {
  return String(typeof value === "string" ? value.trim() : "").slice(0, max);
}

function number(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** The scorer rounds to one decimal; a stray digit would change the displayed band edge. */
function score(value) {
  const n = number(value);
  if (n === null) return null;
  return Math.min(100, Math.max(0, Math.round(n * 100) / 100));
}

const { db, close } = await connect();
const rows = await db.collection("appraisals").find({}).sort({ createdAt: 1, _id: 1 }).toArray();
const values = [];
let repaired = 0;
let skipped = 0;

for (const d of rows) {
  const id = uuidOf(d._id);
  const subject = memberKey(d.subjectUserId);
  const season = SEASONS.includes(d.season) ? d.season : "";
  const year = number(d.seasonYear);
  if (!id) {
    skipped += 1;
    console.error(`skipped ${d._id}: unconvertible id`);
    continue;
  }
  if (!subject) {
    skipped += 1;
    console.error(`skipped ${id}: no member the form belongs to`);
    continue;
  }
  if (!season || !year || year <= 2000 || year >= 3000) {
    skipped += 1;
    console.error(`skipped ${id}: season "${d.season}" ${d.seasonYear} cannot be placed on a panel`);
    continue;
  }

  const type = TYPES.includes(d.type) ? d.type : "individual";
  if (type !== d.type) {
    repaired += 1;
    console.error(`repaired ${id}: unknown type "${d.type}", filed as individual`);
  }

  let status = STATUSES.includes(d.status) ? d.status : "assigned";
  if (status !== d.status) {
    repaired += 1;
    console.error(`repaired ${id}: unknown status "${d.status}", reopened as assigned`);
  }

  let value = score(d.score);
  let band = BANDS.includes(d.band) ? d.band : null;
  if (value === null && band) value = 0;
  if (value === null || !band) {
    if (status !== "assigned") {
      // A reviewed form needs both halves of the result; the answers survive, the
      // member files it again, and the score is re-derived by the scorer.
      console.error(`repaired ${id}: ${status} with ${value === null ? "no score" : "no band"}, reopened as assigned`);
      status = "assigned";
    }
  } else if (!BANDS.includes(d.band)) {
    band = bandFor(value);
    repaired += 1;
    console.error(`repaired ${id}: band "${d.band}" re-derived from ${value}`);
  }
  if (Number(d.score) !== value && d.score != null) {
    repaired += 1;
    console.error(`repaired ${id}: score ${d.score} clamped to ${value}`);
  }

  const answers = d.answers && typeof d.answers === "object" && !Array.isArray(d.answers)
    ? d.answers
    : {};
  if (!answers && d.answers) {
    repaired += 1;
    console.error(`repaired ${id}: answers were not an object`);
  }
  if (status === "assigned") value = null;

  values.push(
    `  (${lit(id)}::uuid, ${lit(type)}, ${lit(subject)}, ${lit(text(d.subjectName, 200) || "Member")},` +
      ` ${d.department ? lit(text(d.department, 80)) : "null"}, ${lit(season)}, ${lit(year)}, ${lit(status)},` +
      ` ${lit(answers)}::jsonb, ${value ?? "null"}, ${band ? lit(band) : "null"},` +
      ` ${memberKey(d.assignedBy) ? lit(memberKey(d.assignedBy)) : "null"},` +
      ` ${lit(text(d.assignedByName, 200) || null)}, ${iso(d.assignedAt ?? d.createdAt)},` +
      ` ${iso(d.submittedAt)}, ${lit(text(d.reviewNotes, 2000))},` +
      ` ${memberKey(d.reviewedBy) ? lit(memberKey(d.reviewedBy)) : "null"},` +
      ` ${lit(text(d.reviewedByName, 200) || null)}, ${iso(d.reviewedAt)},` +
      ` ${iso(d.createdAt)}, ${iso(d.updatedAt ?? d.createdAt)})`,
  );
}

console.log(
  [
    "-- Appraisals, copied from MongoDB by scripts/export-appraisals-sql.mjs --private.",
    "-- Names members and their review notes: apply with `supabase db query --linked -f`, never commit.",
    "",
    values.length
      ? [
          "insert into public.appraisals",
          "  (id, type, subject_user_id, subject_name, department, season, season_year, status,",
          "   answers, score, band, assigned_by, assigned_by_name, assigned_at, submitted_at,",
          "   review_notes, reviewed_by, reviewed_by_name, reviewed_at, created_at, updated_at)",
          "values",
          values.join(",\n"),
          "",
          "on conflict (id) do nothing;",
        ].join("\n")
      : "-- no appraisal rows found",
  ].join("\n"),
);
console.error(
  `appraisal rows: ${values.length}, repaired: ${repaired}, skipped: ${skipped}, total in mongo: ${rows.length}`,
);

await close();
