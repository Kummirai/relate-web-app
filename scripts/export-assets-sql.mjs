/**
 * Mongo → Supabase SQL for the asset-register port
 * (mobile_app/supabase/migrations/20260416_assets.sql).
 *
 *   node --env-file=.env.local scripts/export-assets-sql.mjs --private > "$TEMP/relate-assets.sql"
 *
 * What the organisation owns, who registered it and when — internal rather than
 * public, and it names members in `created_by`. So the output goes to a file
 * outside the repos, is applied once with `supabase db query --linked -f`, and is
 * never committed. Apply after the migration.
 *
 * Idempotent: each row keeps a uuid derived from its ObjectId, so a second run
 * collides on the primary key and does nothing instead of duplicating.
 *
 * Reads only; nothing is written to Mongo.
 */
import { connect } from "./lib/mongo.mjs";

if (!process.argv.includes("--private")) {
  console.error("This export is internal data: pass --private and write it to a file outside the repos.");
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

const CATEGORIES = [
  "Computer",
  "Mobile phone",
  "Tablet",
  "Printer",
  "Audio & visual",
  "Furniture",
  "Vehicle",
  "Tools",
  "Other",
];

/** The RPC's own normalisation, applied on the way in so no row needs a repair. */
function category(value) {
  const want = String(value ?? "").trim().toLowerCase();
  return CATEGORIES.find((c) => c.toLowerCase() === want) ?? "Other";
}

function text(value, max) {
  return String(typeof value === "string" ? value.trim() : "").slice(0, max);
}

function year(value) {
  if (value === null || value === undefined || value === "") return "null";
  const n = Number(value);
  if (!Number.isFinite(n)) return "null";
  const y = Math.trunc(n);
  return y >= 1900 && y <= 2100 ? String(y) : "null";
}

const { db, close } = await connect();
const rows = await db.collection("assets").find({}).sort({ createdAt: 1, _id: 1 }).toArray();
const values = [];
let replaced = 0;

for (const d of rows) {
  const id = uuidOf(d._id);
  const name = text(d.name, 160);
  if (!id || !name) {
    replaced += 1;
    console.error(`skipped ${d._id}: ${!id ? "unconvertible id" : ""}${!id && !name ? " and " : ""}${!name ? "blank name" : ""}`);
    continue;
  }
  values.push(
    `  (${lit(id)}::uuid, ${lit(name)}, ${lit(category(d.category))}, ${lit(text(d.description, 2000))},` +
      ` ${year(d.year)}, ${lit(text(d.model, 160))}, ${lit(text(d.serialNumber, 160))},` +
      ` ${d.createdBy ? lit(String(d.createdBy)) : "null"}, ${d.createdByName ? lit(String(d.createdByName)) : "null"},` +
      ` ${iso(d.createdAt)}, ${iso(d.updatedAt ?? d.createdAt)})`,
  );
}

console.log(
  [
    "-- Asset register, copied from MongoDB by scripts/export-assets-sql.mjs --private.",
    "-- Internal data: apply with `supabase db query --linked -f`, never commit.",
    "",
    values.length
      ? [
          "insert into public.assets",
          "  (id, name, category, description, year, model, serial_number,",
          "   created_by, created_by_name, created_at, updated_at)",
          "values",
          values.join(",\n"),
          "",
          "on conflict (id) do nothing;",
        ].join("\n")
      : "-- no asset rows found",
  ].join("\n"),
);
console.error(`asset rows: ${values.length}, skipped: ${replaced}, total in mongo: ${rows.length}`);

await close();
