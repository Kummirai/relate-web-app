/**
 * Mongo → Supabase SQL for the club-services port
 * (mobile_app/supabase/migrations/20260417_club_services.sql).
 *
 *   node --env-file=.env.local scripts/export-services-sql.mjs --private > "$TEMP/relate-services.sql"
 *
 * Service listings name the poster and the worker who claimed the job, so the
 * output is internal: write it to a file outside the repos, apply it once with
 * `supabase db query --linked -f`, and never commit it. Apply after the migration.
 *
 * Idempotent: each row keeps a uuid derived from its ObjectId, so a second run
 * collides on the primary key and does nothing instead of duplicating.
 *
 * The submission/review/payment documents are copied as they stand, only with the
 * dates written the way `public.app_iso` renders them, because those three columns
 * are read back by the consoles verbatim. Member keys stay in the 24-character
 * legacy form that `profiles.legacy_id` carries.
 *
 * Reads only; nothing is written to Mongo.
 */
import { connect } from "./lib/mongo.mjs";

if (!process.argv.includes("--private")) {
  console.error("This export names members: pass --private and write it to a file outside the repos.");
  process.exit(1);
}

const TYPES = ["bug", "design", "other"];
const STATUSES = ["open", "accepted", "submitted", "approved", "closed"];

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

/** Second precision, matching `public.app_iso`, so an edit does not reformat them. */
function stamp(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

function reward(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** http(s) only, the same rule `service_submit` applies when it stores evidence. */
function urls(list, single) {
  const clean = [];
  for (const u of [...(single ? [single] : []), ...(Array.isArray(list) ? list : [])]) {
    const v = String(u ?? "").trim();
    if (/^https?:\/\/\S+$/i.test(v) && !clean.includes(v)) clean.push(v);
  }
  return clean;
}

function submission(d) {
  const s = d.submission;
  if (!s || typeof s !== "object") return null;
  const links = typeof s.githubLink === "string" && /^https?:\/\/\S+$/i.test(s.githubLink.trim())
    ? s.githubLink.trim()
    : null;
  const list = urls(s.imageUrls, s.imageUrl);
  const out = {
    note: text(s.note, 2000),
    githubLink: links,
    imageUrl: list[0] ?? null,
    imageUrls: list,
    submittedAt: stamp(s.submittedAt),
  };
  // A submission with neither note nor deliverable carries nothing worth keeping.
  return out.note || out.githubLink || list.length ? out : null;
}

function review(d) {
  const r = d.review;
  if (!r || typeof r !== "object") return null;
  return {
    approved: r.approved === true,
    note: text(r.note, 2000) || null,
    reviewedBy: memberKey(r.reviewedBy) || null,
    reviewedAt: stamp(r.reviewedAt),
  };
}

function payment(d) {
  const p = d.payment;
  if (!p || typeof p !== "object") return null;
  if (String(p.status ?? "").toLowerCase() !== "paid") return null;
  return {
    status: "paid",
    amount: reward(p.amount),
    accountId: text(p.accountId, 160) || null,
    paidAt: stamp(p.paidAt),
  };
}

const { db, close } = await connect();
const rows = await db.collection("club_services").find({}).sort({ createdAt: 1, _id: 1 }).toArray();
const values = [];
let repaired = 0;

for (const d of rows) {
  const id = uuidOf(d._id);
  const title = text(d.title, 200);
  const description = text(d.description, 20000);
  if (!id || !title || !description) {
    repaired += 1;
    console.error(`skipped ${d._id}: ${!id ? "unconvertible id" : ""}${!id && !title ? ", " : ""}${!title ? "blank title" : ""}${!description ? " and blank description" : ""}`);
    continue;
  }

  const worker = memberKey(d.acceptedById);
  let status = STATUSES.includes(d.status) ? d.status : "open";
  if ((status === "submitted" || status === "approved") && !worker) {
    // The table refuses reviewed work without a worker; the listing is simply open.
    status = "open";
    repaired += 1;
    console.error(`repaired ${d._id}: ${d.status} with no claimer, opened`);
  }
  if (!memberKey(d.posterId)) {
    repaired += 1;
    console.error(`repaired ${d._id}: no poster id, attributed to unknown`);
  }

  values.push(
    `  (${lit(id)}::uuid, ${lit(title)}, ${lit(description)},` +
      ` ${lit(TYPES.includes(d.type) ? d.type : "other")}, ${lit(status)},` +
      ` ${d.clubSlug ? lit(text(d.clubSlug, 80)) : "null"}, ${reward(d.rewardAmount) ?? "null"},` +
      ` ${lit(memberKey(d.posterId) || "unknown")}, ${lit(text(d.posterName, 200))},` +
      ` ${worker ? lit(worker) : "null"}, ${lit(text(d.acceptedByName, 200) || null)}, ${iso(d.acceptedAt)},` +
      ` ${iso(d.dueDate)}, ${lit(submission(d))}::jsonb, ${lit(review(d))}::jsonb, ${lit(payment(d))}::jsonb,` +
      ` ${iso(d.createdAt)}, ${iso(d.updatedAt ?? d.createdAt)})`,
  );
}

console.log(
  [
    "-- Club services board, copied from MongoDB by scripts/export-services-sql.mjs --private.",
    "-- Names members: apply with `supabase db query --linked -f`, never commit.",
    "",
    values.length
      ? [
          "insert into public.club_service",
          "  (id, title, description, type, status, club_slug, reward_amount,",
          "   poster_id, poster_name, accepted_by_id, accepted_by_name, accepted_at,",
          "   due_date, submission, review, payment, created_at, updated_at)",
          "values",
          values.join(",\n"),
          "",
          "on conflict (id) do nothing;",
        ].join("\n")
      : "-- no service rows found",
  ].join("\n"),
);
console.error(`service rows: ${values.length}, repaired: ${repaired}, total in mongo: ${rows.length}`);

await close();
