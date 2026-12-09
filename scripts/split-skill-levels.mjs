/**
 * One-shot migration for the catalogue re-split (see scripts/skills-import.json):
 * skills that used to carry one or two levels now carry three, and each level's
 * requirements are a contiguous slice of the old flattened list.
 *
 * skill_progress is keyed {userId, skillId, levelId} and stores `criteria` as a
 * positional array, so every row for an affected skill has to be rebuilt: the
 * old rows are flattened back into one list, then re-sliced to the new levels
 * and written back.
 *
 * Safety:
 *   - a row whose criteria length does not match the pre-split catalogue is left
 *     untouched and reported, so re-running never corrupts data;
 *   - a new level row is only created when that slice has at least one tick (no
 *     phantom enrolments) or a legacy row already exists for that levelId;
 *   - enrolledAt / completedAt are preserved, status is recomputed with the same
 *     rules as lib/skills.ts.
 *
 *   node --env-file=.env.local scripts/split-skill-levels.mjs --dry-run
 *   node --env-file=.env.local scripts/split-skill-levels.mjs --apply
 */
import { connect } from "./lib/mongo.mjs";

/** Pre-split shape per skill: the level ids that existed and how many requirements each held. */
const LEGACY = {
  pulse_smart_saver: { ids: ["1"], counts: [8] },
  prime_smart_saver: { ids: ["1"], counts: [8] },
  pulse_three_year_vision: { ids: ["2"], counts: [4] },
  prime_three_year_vision: { ids: ["2"], counts: [4] },
  surge_01_money_mastery: { ids: ["1"], counts: [4] },
  "budgeting-anchor": { ids: ["1"], counts: [3] },
  "cv-job-search": { ids: ["1"], counts: [3] },
  "time-management": { ids: ["1"], counts: [3] },
  "cooking-on-a-budget": { ids: ["1"], counts: [3] },
  "counselling-basics": { ids: ["1"], counts: [3] },
  "mentoring-couples": { ids: ["1"], counts: [3] },
  "financial-planning-anchor": { ids: ["1", "2"], counts: [3, 3] },
  "first-aid-anchor": { ids: ["1", "2"], counts: [3, 3] },
  "digital-skills-anchor": { ids: ["1", "2"], counts: [3, 3] },
  "faith-resilience": { ids: ["1", "2"], counts: [3, 3] },
  "intimacy-connection": { ids: ["1", "2"], counts: [3, 3] },
  "advanced-communication": { ids: ["1", "2"], counts: [3, 3] },
  "conflict-resolution-synergy": { ids: ["1", "2"], counts: [3, 3] },
  "investing-synergy": { ids: ["1", "2"], counts: [3, 3] },
  "parenting-teens": { ids: ["1", "2"], counts: [3, 3] },
  "marriage-enrichment": { ids: ["1", "2"], counts: [3, 3] },
  "leadership-synergy": { ids: ["1", "2"], counts: [3, 3] },
  "health-wellness-synergy": { ids: ["1", "2"], counts: [3, 3] },
  "faith-legacy": { ids: ["1", "2"], counts: [3, 3] },
};

const apply = process.argv.includes("--apply") && !process.argv.includes("--dry-run");
const SKILL_IDS = Object.keys(LEGACY);

/** Mirrors checksFrom/statusOf in lib/skills.ts so status means the same thing. */
function checksOf(criteria) {
  return criteria.map((row) => row.length > 0 && row.every(Boolean));
}

function statusOf(checks) {
  if (checks.every(Boolean)) return "complete";
  return checks.some(Boolean) ? "in_progress" : "not_started";
}

/** New level slices, read from the live catalogue so the script cannot drift from it. */
function newSlices(levels) {
  const ordered = [...levels].sort((a, b) => (a.levelNumber ?? 0) - (b.levelNumber ?? 0));
  const out = [];
  let at = 0;
  for (const level of ordered) {
    const size = (level.requirements ?? []).length;
    out.push({ levelId: String(level.id), from: at, size });
    at += size;
  }
  return { slices: out, total: at };
}

const { db, close } = await connect();
try {
  const framework = await db.collection("skills").findOne({ id: "framework" });
  if (!framework) throw new Error("skills catalogue {id: 'framework'} not found — seed first");

  const plan = new Map();
  for (const club of framework.clubs ?? []) {
    for (const skill of club.skills ?? []) {
      const legacy = LEGACY[skill.id];
      if (!legacy) continue;
      const { slices, total } = newSlices(skill.levels ?? []);
      const legacyTotal = legacy.counts.reduce((a, b) => a + b, 0);
      if (total !== legacyTotal) {
        console.log(
          `  WARN   ${skill.id}: catalogue now has ${total} requirements, pre-split had ${legacyTotal} — skipped.`,
        );
        plan.delete(skill.id);
        continue;
      }
      plan.set(skill.id, { slices, legacy, clubSlug: club.slug });
    }
  }
  console.log(`Migrating progress for ${plan.size} skill(s).`);

  const progress = db.collection("skill_progress");
  const rows = await progress
    .find({ skillId: { $in: [...plan.keys()] } })
    .project({
      userId: 1,
      skillId: 1,
      clubSlug: 1,
      levelId: 1,
      criteria: 1,
      status: 1,
      enrolledAt: 1,
      completedAt: 1,
    })
    .toArray();

  /** (userId|skillId) -> { byLevel, flat } */
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.userId}|${row.skillId}`;
    if (!groups.has(key)) groups.set(key, { rows: [], skip: false });
    const group = groups.get(key);
    group.rows.push(row);
    const legacy = plan.get(row.skillId)?.legacy;
    const index = legacy ? legacy.ids.indexOf(String(row.levelId)) : -1;
    if (index < 0) {
      group.skip = true;
      group.reason = `levelId "${row.levelId}" is not a pre-split level`;
    } else if ((row.criteria ?? []).length !== legacy.counts[index]) {
      group.skip = true;
      group.reason = `level ${row.levelId} holds ${(row.criteria ?? []).length} rows, expected ${legacy.counts[index]}`;
    }
  }

  let written = 0;
  let created = 0;
  let skipped = 0;

  for (const [key, group] of groups) {
    const { userId, skillId } = group.rows[0];
    if (group.skip) {
      skipped++;
      console.log(`  skip   ${skillId} user=${userId}: ${group.reason} — already split or unexpected.`);
      continue;
    }
    const { slices, legacy, clubSlug } = plan.get(skillId);

    const flat = [];
    legacy.ids.forEach((levelId, i) => {
      const row = group.rows.find((r) => String(r.levelId) === levelId);
      const start = legacy.counts.slice(0, i).reduce((a, b) => a + b, 0);
      for (let n = 0; n < legacy.counts[i]; n++) flat[start + n] = row?.criteria?.[n] ?? [];
    });

    const enrolledAt = group.rows.map((r) => r.enrolledAt).filter(Boolean).sort()[0] ?? null;
    const carried = slices.filter((s) => s.size > 0);
    const summary = carried.map((s) => {
      const slice = flat.slice(s.from, s.from + s.size);
      return `${s.levelId}=${statusOf(checksOf(slice))}`;
    });
    console.log(`  split  ${skillId} user=${userId}: ${summary.join(" ")}`);
    if (!apply) continue;

    const now = new Date();
    for (const s of carried) {
      const slice = flat.slice(s.from, s.from + s.size);
      const checks = checksOf(slice);
      const status = statusOf(checks);
      const existing = group.rows.find((r) => String(r.levelId) === s.levelId);
      if (!existing && status === "not_started") continue;
      const set = {
        criteria: slice,
        checks,
        status,
        completedAt: status === "complete" ? (existing?.completedAt ?? now) : null,
        updatedAt: now,
      };
      if (existing) {
        await progress.updateOne(
          { userId, skillId, levelId: s.levelId },
          { $set: set },
        );
        written++;
      } else {
        await progress.insertOne({
          userId,
          skillId,
          levelId: s.levelId,
          clubSlug: clubSlug ?? "",
          enrolledAt: enrolledAt ?? now,
          createdAt: now,
          ...set,
        });
        created++;
      }
    }
  }

  if (!apply) {
    console.log(`\nDry run — nothing written. ${groups.size} user/skill group(s), ${skipped} skipped. Re-run with --apply.`);
  } else {
    console.log(`\nDone: ${written} row(s) rewritten, ${created} created, ${skipped} skipped.`);
  }
} finally {
  await close();
}
