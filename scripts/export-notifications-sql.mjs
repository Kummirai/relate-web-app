/**
 * Mongo → Supabase SQL for the notification port (mobile_app/supabase/
 * migrations/20260441_notifications_on_postgres.sql and
 * 20260442_push_tokens_on_postgres.sql).
 *
 *   node --env-file=.env.local scripts/export-notifications-sql.mjs > /tmp/ntf.sql
 *
 * Everything here is member data — notification bodies quote prayer requests
 * and help replies, and a push token is a bearer credential for someone's
 * device — so there is no `--catalogue` mode and the output belongs in a file
 * outside the repositories, applied once with
 * `supabase db query --linked -f <file>` and then deleted. Never committed.
 *
 * Idempotent: rows land on the existing unique keys (`id` for notifications,
 * `(user_id, token)` for credentials), so a re-run inserts nothing. Original ids
 * are kept under an `ntf_m_` / `pt_m_` prefix, and the read flags and createdAt
 * values come across unchanged, so the bell shows the same list it always did.
 *
 * Reads only; nothing is written to Mongo.
 */
import { connect } from "./lib/mongo.mjs";

const NUL = String.fromCharCode(0);

function lit(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  if (value instanceof Date) return `'${value.toISOString()}'`;
  if (typeof value === "object") return lit(JSON.stringify(value));
  const text = String(value).split(NUL).join("");
  return `'${text.replace(/'/g, "''")}'`;
}

function iso(value) {
  if (!value) return "null";
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? "null" : `'${d.toISOString()}'::timestamptz`;
}

function jsonObj(value) {
  return lit(JSON.stringify(value && typeof value === "object" ? value : {}));
}

const hex = (doc) => String(doc._id?.$oid ?? doc._id ?? "").replace(/[^0-9a-f]/gi, "");
const idOf = (prefix, doc, fallback) => `${prefix}${hex(doc) || fallback}`.slice(0, 64);

const { db, close } = await connect();

const notifications = await db.collection("notifications").find({}).toArray();
const nativeTokens = await db.collection("push_tokens").find({}).toArray();
const webSubs = await db.collection("web_push_subscriptions").find({}).toArray();

// The rows are keyed by the legacy id the app signs in with. A userId that is
// not in the roster still imports, but nobody will ever read it, so it is worth
// naming in the log rather than discovering later as a quiet inbox gap.
const known = new Set(
  (await db.collection("user").find({}, { projection: { id: 1, _id: 1 } }).toArray())
    .map((u) => String(u.id || u._id || "")),
);

const lines = [
  "-- Imported from Mongo on " + new Date().toISOString(),
  "-- app_notifications + push_tokens, idempotent (on conflict do nothing).",
  "begin;",
];

let foreignUsers = 0;
for (const doc of notifications) {
  const userId = String(doc.userId ?? "").trim();
  if (!userId) continue;
  if (!known.has(userId)) foreignUsers += 1;
  lines.push(
    `insert into public.app_notifications (id, user_id, type, title, body, data, read, created_at)`
    + ` values (${lit(idOf("ntf_m_", doc, `${userId}_${doc.createdAt ?? ""}`))}, ${lit(userId)},`
    + ` ${lit(doc.type ?? "")}, ${lit(doc.title ?? "")}, ${lit(doc.body ?? "")}, ${jsonObj(doc.data)},`
    + ` ${lit(Boolean(doc.read))}, ${iso(doc.createdAt)})`
    + ` on conflict (id) do nothing;`,
  );
}

let credentialRows = 0;
for (const doc of nativeTokens) {
  const userId = String(doc.userId ?? "").trim();
  const token = String(doc.token ?? "").trim();
  if (!userId || !token) continue;
  if (!known.has(userId)) foreignUsers += 1;
  credentialRows += 1;
  lines.push(
    `insert into public.push_tokens (id, user_id, token, platform, device_id, created_at, updated_at)`
    + ` values (${lit(idOf("pt_m_", doc, token))}, ${lit(userId)}, ${lit(token)},`
    + ` ${lit(String(doc.platform ?? "unknown"))}, ${lit(doc.deviceId ? String(doc.deviceId) : null)},`
    + ` ${iso(doc.createdAt ?? doc.updatedAt)}, ${iso(doc.updatedAt ?? doc.createdAt)})`
    + ` on conflict (user_id, token) do nothing;`,
  );
}

for (const doc of webSubs) {
  const userId = String(doc.userId ?? "").trim();
  const endpoint = String(doc.endpoint ?? "").trim();
  const p256dh = String(doc.keys?.p256dh ?? doc.p256dh ?? "").trim();
  const auth = String(doc.keys?.auth ?? doc.auth ?? "").trim();
  // Without the pair the endpoint cannot be encrypted for, so it would only
  // fail at send time. The app re-registers a complete subscription on launch.
  if (!userId || !endpoint || !p256dh || !auth) continue;
  credentialRows += 1;
  lines.push(
    `insert into public.push_tokens (id, user_id, token, platform, device_id, subscription, created_at, updated_at)`
    + ` values (${lit(idOf("pt_m_", doc, endpoint))}, ${lit(userId)}, ${lit(endpoint)}, 'web',`
    + ` ${lit(doc.deviceId ? String(doc.deviceId) : null)},`
    + ` ${jsonObj({ endpoint, keys: { p256dh, auth } })},`
    + ` ${iso(doc.createdAt ?? doc.updatedAt)}, ${iso(doc.updatedAt ?? doc.createdAt)})`
    + ` on conflict (user_id, token) do nothing;`,
  );
}

lines.push("commit;", "notify pgrst, 'reload schema';");
process.stdout.write(lines.join("\n") + "\n");

console.error(
  `notifications ${notifications.length}, credentials ${credentialRows}`
  + ` (native ${nativeTokens.length}, web ${webSubs.length}),`
  + ` rows whose userId is not in the Mongo user roster: ${foreignUsers}`,
);
await close();
