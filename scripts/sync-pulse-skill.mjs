/**
 * Syncs the Pulse club's skills in the live framework from
 * scripts/skills-import.json.
 *
 * The framework doc is otherwise replaced wholesale by seed-catalogs.mjs,
 * which would also publish unrelated drift in other clubs. This script
 * touches only the Pulse club's skills array.
 *
 * Usage (from the backend directory):
 *
 *   node --env-file=.env.local scripts/sync-pulse-skill.mjs           # dry run
 *   node --env-file=.env.local scripts/sync-pulse-skill.mjs --apply   # write
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connect } from "./lib/mongo.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const apply = process.argv.includes("--apply");

const catalog = JSON.parse(await readFile(path.join(here, "skills-import.json"), "utf8"));
const pulseCatalog = (catalog.clubs ?? []).find((club) => club.slug === "pulse");
if (!pulseCatalog) {
  console.error("Pulse club not found in skills-import.json. Aborting.");
  process.exit(1);
}
const nextSkills = pulseCatalog.skills ?? [];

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

  const currentSkills = Array.isArray(pulse.skills) ? pulse.skills : [];
  console.log("Live Pulse skills:");
  for (const skill of currentSkills) {
    console.log(`  - ${skill.id}  ${skill.name ?? ""}`);
  }
  console.log(`\nskills-import.json Pulse skills: ${nextSkills.length}`);
  for (const skill of nextSkills) {
    console.log(`  - ${skill.id}  ${skill.name ?? ""}`);
  }

  const same =
    currentSkills.length === nextSkills.length &&
    nextSkills.every((skill) => currentSkills.some((row) => row.id === skill.id));
  if (same) {
    console.log("\nLive framework already matches. Nothing to do.");
    process.exit(0);
  }

  if (!apply) {
    console.log("\nDry run. Re-run with --apply to write this Pulse skills array.");
    process.exit(0);
  }

  const result = await collection.updateOne(
    { id: "framework" },
    { $set: { "clubs.$[club].skills": nextSkills, updatedAt: new Date() } },
    { arrayFilters: [{ "club.slug": "pulse" }] },
  );
  console.log(
    `\nMatched ${result.matchedCount}, modified ${result.modifiedCount}. Pulse skills synced.`,
  );
} finally {
  await close();
}
