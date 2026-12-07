/**
 * One-off cleanup for the sample couple used in demos.
 *
 * Clears every Spark couple record for the named users so the invite/accept
 * flow can be demonstrated again from scratch. User accounts and club
 * memberships are deliberately left untouched.
 *
 * Dry run (default):
 *   node --env-file=.env.local scripts/reset-spark-sample-couple.mjs
 * Apply:
 *   node --env-file=.env.local scripts/reset-spark-sample-couple.mjs --apply
 */
import { connect } from "./lib/mongo.mjs";

const NAMES = ["Jane Smith", "John Smith"];
const APPLY = process.argv.includes("--apply");

const COUPLE_OWNED = [
  "lesson_progress",
  "private_answers",
  "reveal_state",
  "vision",
  "couple_goal",
  "progress_updates",
  "spark_contributions",
  "spark_monthly_checks",
  "spark_our_rules",
  "spark_money_date",
  "spark_midseason",
  "spark_extra_ways",
  "spark_paperwork",
  "spark_mentor",
  "spark_season_summary",
];

const { db, close } = await connect();

try {
  const users = await db
    .collection("user")
    .find({ name: { $in: NAMES.map((name) => new RegExp(`^${name}$`, "i")) } })
    .project({ _id: 1, id: 1, name: 1 })
    .toArray();

  if (!users.length) {
    console.log("No matching users found. Nothing to do.");
    process.exit(0);
  }

  const userIds = [
    ...new Set(
      users.flatMap((u) => [u._id?.toString(), u.id ? String(u.id) : null]).filter(Boolean),
    ),
  ];

  console.log(`Users (${users.length}):`);
  for (const u of users) console.log(`  ${u._id?.toString()}  ${u.name}`);

  const couples = await db
    .collection("couples")
    .find({ $or: [{ spouseA: { $in: userIds } }, { spouseB: { $in: userIds } }] })
    .toArray();
  const coupleIds = couples.map((c) => c._id.toString());

  console.log(`\nCouples (${couples.length}):`);
  for (const c of couples) {
    console.log(`  ${c._id}  status=${c.status}  A=${c.spouseA}  B=${c.spouseB}`);
  }

  const invitations = await db
    .collection("couple_invitations")
    .find({ inviterId: { $in: userIds } })
    .toArray();
  console.log(`\nInvitations (${invitations.length}):`);
  for (const i of invitations) {
    console.log(`  ${i._id}  status=${i.status}  code=${i.code}  inviter=${i.inviterId}`);
  }

  const counts = {};
  for (const name of COUPLE_OWNED) {
    counts[name] = coupleIds.length
      ? await db.collection(name).countDocuments({ coupleId: { $in: coupleIds } })
      : 0;
  }
  const sparkNotifications = await db.collection("notifications").countDocuments({
    userId: { $in: userIds },
    "data.section": "spark",
  });

  console.log("\nCouple records:");
  for (const [name, count] of Object.entries(counts)) console.log(`  ${name}: ${count}`);
  console.log(`  spark notifications: ${sparkNotifications}`);

  if (!APPLY) {
    console.log("\nDry run. Re-run with --apply to delete these records.");
    process.exit(0);
  }

  const deleted = {};
  for (const name of COUPLE_OWNED) {
    deleted[name] = coupleIds.length
      ? (await db.collection(name).deleteMany({ coupleId: { $in: coupleIds } })).deletedCount
      : 0;
  }
  deleted.couples = coupleIds.length
    ? (await db.collection("couples").deleteMany({ _id: { $in: coupleIds } })).deletedCount
    : 0;
  deleted.couple_invitations = (
    await db.collection("couple_invitations").deleteMany({ inviterId: { $in: userIds } })
  ).deletedCount;
  deleted.notifications = (
    await db.collection("notifications").deleteMany({
      userId: { $in: userIds },
      "data.section": "spark",
    })
  ).deletedCount;

  console.log("\nDeleted:");
  for (const [name, count] of Object.entries(deleted)) console.log(`  ${name}: ${count}`);
} finally {
  await close();
}
