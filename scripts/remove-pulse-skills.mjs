/**
 * Removes every skill from the Pulse club in the live skills framework.
 *
 * The framework doc is otherwise replaced wholesale from
 * scripts/skills-import.json by scripts/seed-catalogs.mjs skills, which would
 * also publish unrelated drift in the JSON. This script touches only the
 * Pulse club's skills array.
 *
 * Usage (from the backend directory):
 *
 *   node --env-file=.env.local scripts/remove-pulse-skills.mjs           # dry run
 *   node --env-file=.env.local scripts/remove-pulse-skills.mjs --apply   # write
 */
import { connect } from "./lib/mongo.mjs";

const apply = process.argv.includes("--apply");

const { db, close } = await connect();
try {
  const collection = db.collection("skills");
  const doc = await collection.findOne({ id: "framework" }, { projection: { clubs: 1 } });
  if (!doc) {
    console.error('skills framework doc (id "framework") not found. Aborting.');
    process.exit(1);
  }
  const pulse = (doc.clubs ?? []).find((club) => club.slug === "pulse");
  if (!pulse) {
    console.error("Pulse club not found in the framework. Aborting.");
    process.exit(1);
  }
  const skills = Array.isArray(pulse.skills) ? pulse.skills : [];
  console.log(`Pulse skills in the live framework: ${skills.length}`);
  for (const skill of skills) {
    console.log(`  - ${skill.id}  ${skill.name ?? ""}`);
  }
  if (!skills.length) {
    console.log("Nothing to remove.");
    process.exit(0);
  }
  if (!apply) {
    console.log("\nDry run. Re-run with --apply to remove these from the live framework.");
    process.exit(0);
  }
  const result = await collection.updateOne(
    { id: "framework" },
    {
      $set: {
        "clubs.$[club].skills": [],
        updatedAt: new Date(),
      },
    },
    { arrayFilters: [{ "club.slug": "pulse" }] },
  );
  console.log(`\nMatched ${result.matchedCount}, modified ${result.modifiedCount}.`);
} finally {
  await close();
}
