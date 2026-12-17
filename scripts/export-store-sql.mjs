/**
 * Mongo → Supabase SQL for the store port (mobile_app/supabase/migrations/
 * 20260413_store_orders.sql).
 *
 *   node --env-file=.env.local scripts/export-store-sql.mjs --catalogue
 *   node --env-file=.env.local scripts/export-store-sql.mjs --private
 *
 * --catalogue prints the store_items rows, which are admin-authored product
 * data and belong in the repository as a migration.
 *
 * --private prints the historic orders and the bank details. Those carry buyer
 * names, phone numbers and an account number, so the output is piped to a file
 * outside the repos and applied once with `supabase db query --linked -f <file>`
 * — never committed.
 *
 * Reads only; nothing is written to Mongo.
 */
import { connect } from "./lib/mongo.mjs";

const mode = process.argv.includes("--catalogue")
  ? "catalogue"
  : process.argv.includes("--private")
    ? "private"
    : null;

if (!mode) {
  console.error("Pick one: --catalogue (product rows) or --private (orders, banking).");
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

function jsonArr(value) {
  return lit(JSON.stringify(Array.isArray(value) ? value : []));
}

function jsonObj(value) {
  return lit(JSON.stringify(value && typeof value === "object" ? value : {}));
}

/** `id` doubles as the Mongo _id in the RPC DTOs, so the slug is the key. */
function itemRow(doc) {
  return [
    lit(doc.id),
    lit(doc.name),
    lit(doc.category),
    lit(Number(doc.price) || 0),
    doc.offerPrice === null || doc.offerPrice === undefined ? "null" : lit(Number(doc.offerPrice)),
    lit(doc.blurb ?? ""),
    lit(doc.image ?? ""),
    jsonArr(doc.images),
    jsonArr(doc.sizes),
    jsonArr(doc.details),
    doc.rating === null || doc.rating === undefined ? "null" : lit(Number(doc.rating)),
    lit(doc.inStock !== false),
    lit(doc.active !== false),
    iso(doc.createdAt),
    iso(doc.updatedAt),
  ].join(", ");
}

function orderRow(doc) {
  const eta =
    typeof doc.eta === "string" && /^\d{4}-\d{2}-\d{2}$/.test(doc.eta) ? lit(doc.eta) : "null";
  return [
    lit(doc.orderNumber),
    lit(String(doc.userId ?? "")),
    lit(doc.customerName ?? ""),
    lit(doc.phone ?? ""),
    lit(doc.email ?? ""),
    lit(doc.note ?? ""),
    jsonArr(doc.items),
    lit(Number(doc.subtotal) || 0),
    lit(Number(doc.total) || 0),
    lit(doc.currency || "ZAR"),
    lit(["received", "payment_received", "shipped", "delivered", "cancelled"].includes(doc.status) ? doc.status : "received"),
    jsonArr(doc.statusHistory),
    eta,
    iso(doc.createdAt),
    iso(doc.updatedAt),
  ].join(", ");
}

const { db, close } = await connect();
const lines = [];

if (mode === "catalogue") {
  const items = await db.collection("store_items").find({}).sort({ createdAt: 1 }).toArray();
  lines.push(
    "-- Store catalogue, copied from MongoDB store_items by scripts/export-store-sql.mjs.",
    "-- Regenerate rather than hand-edit:  node --env-file=.env.local scripts/export-store-sql.mjs --catalogue",
    "",
    "insert into public.store_items",
    "  (id, name, category, price, offer_price, blurb, image, images, sizes, details, rating, in_stock, active, created_at, updated_at)",
    "values",
  );
  lines.push(items.map((d) => `  (${itemRow(d)})`).join(",\n") || "  (null)");
  lines.push("", "on conflict (id) do nothing;", "");
  console.log(lines.join("\n"));
  console.error(`catalogue rows: ${items.length}`);
} else {
  const orders = await db.collection("orders").find({}).sort({ createdAt: 1 }).toArray();
  const settings = await db
    .collection("settings")
    .find({ _id: { $in: ["sponsorship_banking", "store_order_counter"] } })
    .toArray();
  const banking = settings.find((s) => s._id === "sponsorship_banking");
  const counter = settings.find((s) => s._id === "store_order_counter");

  if (orders.length) {
    lines.push(
      "-- Historic receipts, copied from MongoDB orders by scripts/export-store-sql.mjs --private.",
      "-- Buyer names, phone numbers and emails: apply, do not commit.",
      "",
      "insert into public.store_orders",
      "  (order_number, user_id, customer_name, phone, email, note, items, subtotal, total, currency, status, status_history, eta, created_at, updated_at)",
      "values",
    );
    lines.push(orders.map((d) => `  (${orderRow(d)})`).join(",\n"));
    lines.push("", "on conflict (order_number) do nothing;", "");
  }

  if (banking?.banking) {
    lines.push(
      "-- The bank details printed on every receipt, shared with sponsorship pledges.",
      "insert into public.app_settings (key, value, updated_at)",
      `values ('sponsorship_banking', ${jsonObj({ banking: banking.banking })}, ${iso(banking.updatedAt ?? banking.createdAt)})`,
      "on conflict (key) do nothing;",
      "",
    );
  }

  if (counter) {
    // The RPC restarts the sequence when the stored year is not the current one,
    // so seeding this year with the live counter is what avoids reusing a number.
    lines.push(
      "-- Resume the receipt counter where Mongo left off.",
      "insert into public.app_settings (key, value, updated_at)",
      `values ('store_order_counter', ${jsonObj({ year: new Date().getFullYear(), seq: Number(counter.seq) || 0 })}, ${iso(counter.createdAt)})`,
      "on conflict (key) do update set value = excluded.value, updated_at = now();",
      "",
    );
  }

  console.log(lines.join("\n"));
  console.error(`order rows: ${orders.length}, settings rows: ${settings.length}`);
}

await close();
