/**
 * Mongo → Supabase SQL for the board governance port
 * (mobile_app/supabase/migrations/20260419_board_governance.sql).
 *
 *   node --env-file=.env.local scripts/export-board-sql.mjs --private > "$TEMP/relate-board.sql"
 *
 * Every sitting lists the whole board by name and the minutes quote what was
 * decided about them, so the output is internal: write it to a file outside the
 * repos, apply it once with `supabase db query --linked -f`, and never commit it.
 * Apply after the migration.
 *
 * The meeting rows are mostly already there: 20260409 copied a reduced version of
 * each sitting for the calendar feed, keyed by the same bare ObjectId this export
 * uses. So the meetings insert is an upsert that fills the seven calendar columns
 * and the seven the governance port added, while the minutes insert is a plain
 * `do nothing` — a second run must not invent a second record for one sitting.
 *
 * Ids stay in Mongo's 24-character form rather than becoming uuids, because the
 * calendar rows already use them and the app has them in stored links; new rows
 * written by the RPCs get uuids, and `public.board_id` accepts both.
 *
 * What this script does is make each document satisfy the column rules, which are
 * the normalisation the read helpers already apply: agenda lines become
 * {text, subs} pairs even when Mongo stored a bare string, the register is
 * rebuilt with all five keys so an early row without a `reason` reads like a
 * later one, minutes sections are capped and titled, and the 48-hour pair is
 * recomputed when a row is missing one. Anything that cannot be placed is named
 * on stderr and skipped.
 *
 * Reads only; nothing is written to Mongo.
 */
import { connect } from "./lib/mongo.mjs";

if (!process.argv.includes("--private")) {
  console.error("This export names board members and their minutes: pass --private and write it to a file outside the repos.");
  process.exit(1);
}

const MEETING_STATUSES = ["SCHEDULED", "COMPLETED", "CANCELLED"];
const RSVP_STATUSES = ["ATTENDING", "APOLOGY", "PENDING"];
const TASK_STATUSES = ["PENDING", "IN_PROGRESS", "DONE"];
const NUL = new RegExp(String.fromCharCode(0), "g");

/** Standard SQL string literal. Backslashes stay literal under standard_conforming_strings. */
function lit(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  if (value instanceof Date) return iso(value);
  if (typeof value === "object") return lit(JSON.stringify(value));
  // Postgres text rejects a NUL byte, and a note typed on a phone can carry one.
  const clean = String(value).replace(NUL, "");
  return `'${clean.replace(/'/g, "''")}'`;
}

function iso(value) {
  if (!value) return "null";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "null" : `'${date.toISOString()}'::timestamptz`;
}

/** A member key, in the form the RPCs match. Empty when the document has none. */
function memberKey(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  return /^[0-9a-f]{24}$/i.test(raw) ? raw.toLowerCase() : raw;
}

/** An id the RPCs would accept, or empty. Both shapes are in circulation. */
function idKey(value) {
  const raw = String(value ?? "").trim();
  if (/^[0-9a-f]{24}$/.test(raw)) return raw.toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) return raw.toLowerCase();
  return "";
}

function text(value, max) {
  return String(typeof value === "string" ? value.trim() : "").replace(NUL, "").slice(0, max);
}

/** Second precision, the way `public.app_iso` renders every timestamp the app reads. */
function stamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

function json(value) {
  return lit(JSON.stringify(value));
}

/** `serializeAgenda`, with the caps `public.board_agenda_json` enforces. */
function agendaRows(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) =>
      typeof entry === "string"
        ? { text: text(entry, 240), subs: [] }
        : {
            text: text(entry?.text, 240),
            subs: (Array.isArray(entry?.subs) ? entry.subs : [])
              .map((sub) => text(sub, 240))
              .filter(Boolean)
              .slice(0, 20),
          },
    )
    .filter((item) => item.text)
    .slice(0, 60);
}

/** The register in the one shape the screens read, as `public.board_rsvp_array` rebuilds it. */
function rsvpRows(value, log, id) {
  if (!Array.isArray(value)) return [];
  if (value.some((entry) => !entry || typeof entry !== "object")) {
    log(`repaired ${id}: the register held entries that were not objects`);
  }
  return value
    .filter((entry) => entry && typeof entry === "object")
    .map((entry) => ({
      userId: memberKey(entry.userId),
      name: text(entry.name, 120) || "Board member",
      role: text(entry.role, 40) || "admin",
      status: RSVP_STATUSES.includes(entry.status) ? entry.status : "PENDING",
      reason: text(entry.reason, 300),
    }))
    .filter((entry, index, all) =>
      entry.userId && all.findIndex((other) => other.userId === entry.userId) === index)
    .slice(0, 400);
}

/** `sanitizeMinutesSections`, so a stored section is one the archive can render. */
function sectionRows(value) {
  if (!Array.isArray(value)) return [];
  const sections = [];
  for (const entry of value.slice(0, 30)) {
    const title = text(entry?.title, 160);
    const points = (Array.isArray(entry?.points) ? entry.points : [])
      .map((point) => text(point, 2000))
      .filter(Boolean)
      .slice(0, 40);
    if (!title && !points.length) continue;
    sections.push({ title: title || "Notes", points });
  }
  return sections;
}

/** Action items keep whatever id they arrived with; only the vocabulary is policed. */
function itemRows(value, log, id) {
  if (!Array.isArray(value)) return [];
  const items = [];
  for (const entry of value.slice(0, 50)) {
    if (!entry || typeof entry !== "object") continue;
    const description = text(entry.taskDescription, 500);
    if (!description) continue;
    const status = TASK_STATUSES.includes(entry.status) ? entry.status : "PENDING";
    if (entry.status && status !== entry.status) {
      log(`repaired ${id}: action item "${String(entry.taskId || "")}" had status ${entry.status}`);
    }
    const item = {
      taskId: text(entry.taskId, 64) || crypto.randomUUID(),
      assigneeId: memberKey(entry.assigneeId),
      assigneeName: text(entry.assigneeName, 120) || "Board member",
      taskDescription: description,
      dueDate: stamp(entry.dueDate),
      status,
    };
    if (entry.updatedAt) item.updatedAt = stamp(entry.updatedAt);
    items.push(item);
  }
  return items;
}

/** `minutesWindow`, for the rows that never recorded it. */
function windowOf(meetingDate, publishedAt) {
  const hours = (publishedAt.getTime() - meetingDate.getTime()) / 3600000;
  if (!Number.isFinite(hours)) return null;
  return { hours: Math.round(Math.max(0, hours) * 10) / 10, within: hours <= 48 };
}

const { db, close } = await connect();
const notes = [];
const log = (message) => notes.push(message);

const meetings = await db
  .collection("board_meetings")
  .find({})
  .sort({ scheduledDate: 1, _id: 1 })
  .toArray();
const minutes = await db
  .collection("board_minutes")
  .find({})
  .sort({ publishedAt: 1, _id: 1 })
  .toArray();

// ---------------------------------------------------------------------------
// Sittings
// ---------------------------------------------------------------------------

const meetingRows = [];
const meetingIds = new Set();
let skippedMeetings = 0;

for (const d of meetings) {
  const id = String(d._id ?? "").toLowerCase();
  if (!/^[0-9a-f]{24}$/.test(id)) {
    skippedMeetings += 1;
    log(`skipped meeting ${d._id}: unconvertible id`);
    continue;
  }
  if (meetingIds.has(id)) {
    skippedMeetings += 1;
    log(`skipped meeting ${id}: the schedule already holds it`);
    continue;
  }
  meetingIds.add(id);

  const title = text(d.title, 160) || "Board meeting";
  const scheduled = d.scheduledDate instanceof Date ? d.scheduledDate : new Date(d.scheduledDate ?? NaN);
  const hasDate = !Number.isNaN(scheduled.getTime());
  if (!hasDate) log(`carried meeting ${id}: "${title}" has no date the calendar can place`);

  const status = MEETING_STATUSES.includes(d.status) ? d.status : "SCHEDULED";
  if (status !== d.status) {
    log(`repaired ${id}: unknown status "${d.status}", shown as scheduled`);
  }

  const link = text(d.meetingLink, 600);
  if (d.meetingLink && !/^https?:\/\//i.test(link)) {
    log(`repaired ${id}: meeting link "${link.slice(0, 40)}" is not a URL, kept as text`);
  }

  const rsvps = rsvpRows(d.rsvps, log, id);
  const minutesId = idKey(d.minutesId);
  if (d.minutesId && !minutesId) {
    log(`repaired ${id}: minutes pointer "${String(d.minutesId).slice(0, 32)}" is not an id`);
  }

  meetingRows.push(
    `  (${lit(id)}, ${lit(text(d.title, 160))}, ${iso(hasDate ? scheduled : null)},` +
      ` ${lit(text(d.location, 200))}, ${lit(status)}, ${lit(link)},` +
      ` ${json(agendaRows(d.agenda))}::jsonb, ${json(rsvps)}::jsonb,` +
      ` ${memberKey(d.createdBy) ? lit(memberKey(d.createdBy)) : "null"},` +
      ` ${lit(text(d.createdByName, 200))}, ${minutesId ? lit(minutesId) : "null"},` +
      ` ${iso(d.minutesPublishedAt)}, ${iso(d.createdAt)}, ${iso(d.updatedAt ?? d.createdAt)})`,
  );
}

// ---------------------------------------------------------------------------
// Minutes
// ---------------------------------------------------------------------------

const minuteRows = [];
const seenFor = new Set();
let skippedMinutes = 0;

for (const d of minutes) {
  const id = String(d._id ?? "").toLowerCase();
  if (!/^[0-9a-f]{24}$/.test(id)) {
    skippedMinutes += 1;
    log(`skipped minutes ${d._id}: unconvertible id`);
    continue;
  }
  const meetingId = idKey(d.meetingId);
  if (meetingId) {
    if (seenFor.has(meetingId)) {
      // One record per sitting is the rule the publish RPC enforces, and the
      // earlier logging of a sitting is the one the archive has been showing.
      skippedMinutes += 1;
      log(`skipped minutes ${id}: sitting ${meetingId} already has a record`);
      continue;
    }
    seenFor.add(meetingId);
  }
  if (d.meetingId && !meetingId) {
    log(`repaired ${id}: meeting pointer "${String(d.meetingId).slice(0, 32)}" is not an id, filed on its own`);
  }

  const summary = text(d.summary, 20000);
  if (!summary) log(`carried minutes ${id}: the record has no summary text`);

  const meetingDate = d.meetingDate instanceof Date ? d.meetingDate : new Date(d.meetingDate ?? NaN);
  const publishedAt = d.publishedAt instanceof Date ? d.publishedAt : new Date(d.publishedAt ?? NaN);
  const hasMeetingDate = !Number.isNaN(meetingDate.getTime());
  const hasPublishedAt = !Number.isNaN(publishedAt.getTime());

  let hours = Number(d.hoursAfterMeeting);
  let within = d.within48h !== false;
  if (!Number.isFinite(hours) || hours < 0) {
    const derived = hasMeetingDate && hasPublishedAt ? windowOf(meetingDate, publishedAt) : null;
    if (derived) {
      hours = derived.hours;
      within = derived.within;
      log(`repaired ${id}: 48-hour figures recomputed as ${hours}h, ${within ? "inside" : "outside"} the window`);
    } else {
      hours = null;
      within = d.within48h === true;
      log(`carried minutes ${id}: no dates to measure the window against`);
    }
  } else {
    hours = Math.round(Math.min(99999.9, Math.max(0, hours)) * 10) / 10;
    within = hours <= 48;
    if ((d.within48h === false) !== !within) {
      log(`repaired ${id}: within48h ${String(d.within48h)} disagrees with ${hours}h, following the hours`);
    }
  }

  const url = text(d.minutesDocumentUrl, 600);
  if (d.minutesDocumentUrl && !/^https?:\/\//i.test(url)) {
    log(`repaired ${id}: document link "${url.slice(0, 40)}" is not a URL, kept as text`);
  }

  minuteRows.push(
    `  (${lit(id)}, ${meetingId ? lit(meetingId) : "null"},` +
      ` ${lit(text(d.meetingTitle, 160) || "Board meeting")},` +
      ` ${iso(hasMeetingDate ? meetingDate : null)},` +
      ` ${memberKey(d.publishedBy) ? lit(memberKey(d.publishedBy)) : "null"},` +
      ` ${lit(text(d.publishedByName, 200) || "Secretary")},` +
      ` ${iso(hasPublishedAt ? publishedAt : null)}, ${hours === null ? "null" : lit(hours)}, ${lit(within)},` +
      ` ${lit(summary)}, ${json(sectionRows(d.sections))}::jsonb,` +
      ` ${json(itemRows(d.actionItems, log, id))}::jsonb, ${lit(url)},` +
      ` ${iso(d.editedAt)}, ${lit(text(d.editedByName, 200))},` +
      ` ${iso(d.createdAt ?? d.publishedAt)}, ${iso(d.updatedAt ?? d.createdAt ?? d.publishedAt)})`,
  );
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

console.log(
  [
    "-- Board governance, copied from MongoDB by scripts/export-board-sql.mjs --private.",
    "-- Names board members and quotes their minutes: apply with `supabase db query --linked -f`, never commit.",
    "",
    meetingRows.length
      ? [
          "insert into public.board_meetings",
          "  (id, title, scheduled_at, location, status, meeting_link, agenda, rsvps,",
          "   created_by, created_by_name, minutes_id, minutes_published_at, created_at, updated_at)",
          "values",
          meetingRows.join(",\n"),
          "on conflict (id) do update set",
          "  title = excluded.title,",
          "  scheduled_at = excluded.scheduled_at,",
          "  location = excluded.location,",
          "  status = excluded.status,",
          "  meeting_link = excluded.meeting_link,",
          "  agenda = excluded.agenda,",
          "  rsvps = excluded.rsvps,",
          "  created_by = excluded.created_by,",
          "  created_by_name = excluded.created_by_name,",
          "  minutes_id = excluded.minutes_id,",
          "  minutes_published_at = excluded.minutes_published_at,",
          "  created_at = excluded.created_at,",
          "  updated_at = excluded.updated_at;",
        ].join("\n")
      : "-- no meeting rows found",
    "",
    minuteRows.length
      ? [
          "insert into public.board_minutes",
          "  (id, meeting_id, meeting_title, meeting_date, published_by, published_by_name,",
          "   published_at, hours_after_meeting, within_48h, summary, sections, action_items,",
          "   minutes_document_url, edited_at, edited_by_name, created_at, updated_at)",
          "values",
          minuteRows.join(",\n"),
          "",
          "on conflict (id) do nothing;",
        ].join("\n")
      : "-- no minutes rows found",
  ].join("\n"),
);

for (const note of notes) console.error(note);
console.error(
  `board: ${meetingRows.length} sittings, ${minuteRows.length} records, ` +
    `skipped ${skippedMeetings}/${skippedMinutes}, in mongo ${meetings.length}/${minutes.length}`,
);

await close();
