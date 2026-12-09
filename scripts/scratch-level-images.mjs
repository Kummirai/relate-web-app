/**
 * Second pass on scripts/skills-import.json: give every level of the skills that
 * already had three levels its own artwork, so the bands stop repeating the
 * skill's one photo. Line-based insert so hand-formatted blocks stay untouched.
 *
 * Run: node scripts/scratch-level-images.mjs [--write]
 */
import { readFileSync, writeFileSync } from "node:fs";

const FILE = new URL("./skills-import.json", import.meta.url);
const IMG = "https://relateworld.org/images/skills/";

const IMAGES = {
  surge_02_freelance_design: ["web-design.jpg", "digital-skills.jpg", "career-growth.jpg"],
  surge_03_build_and_ship: ["software-engineer.jpg", "code-creator.jpg", "leadership.jpg"],
  surge_04_data_for_decisions: ["python.jpg", "financial-strategist.jpg", "career-readiness.jpg"],
  surge_05_video_editing: ["video-editing.jpg", "media-communications.jpg", "leadership-prime.jpg"],

  pulse_smart_saver: ["smart-saver-hands.jpg", "smart-saver-master.jpg", "financial-literacy.jpg"],
  pulse_stress_wellbeing: ["pulse-stress-wellbeing.webp", "stress-wellbeing.webp", "communication.jpg"],
  pulse_networking: ["pulse-networking.webp", "public-speaking.jpg", "career-readiness.jpg"],

  anchor_parenting: ["parenting.jpg", "parenting-prep.jpg", "mentoring.jpg"],
  parenting: ["parenting.jpg", "parenting-prep.jpg", "mentoring.jpg"],
  "financial-legacy": ["financial-legacy.jpg", "financial-strategist.jpg", "financial-freedom.jpg"],
  "stress-wellbeing": ["stress-wellbeing.webp", "health-wellness.jpg", "communication.jpg"],

  "sprout_01_smart_saver": ["smart-saver.jpg", "budgeting.jpg", "financial-freedom.jpg"],
  "sprout_02_graphic_design": ["web-design.jpg", "logic-builder.jpg", "media-communications.jpg"],
  "sprout_03_programming": ["code-creator.jpg", "digital-explorer.jpg", "software-engineer.jpg"],
  "sprout_04_data_science": ["python.jpg", "ms-office.jpg", "digital-skills-prime.jpg"],
};

/** Clubs that share skill ids but need club-qualified image sets. */
const BY_CLUB_SKILL = {
  "pulse/pulse_smart_saver": IMAGES.pulse_smart_saver,
  "pulse/pulse_stress_wellbeing": IMAGES.pulse_stress_wellbeing,
  "pulse/pulse_networking": IMAGES.pulse_networking,
  "prime/prime_smart_saver": ["smart-saver-hands.jpg", "smart-saver-master.jpg", "financial-literacy.jpg"],
  "prime/prime_stress_wellbeing": ["pulse-stress-wellbeing.webp", "stress-wellbeing.webp", "communication.jpg"],
  "prime/prime_networking": ["pulse-networking.webp", "public-speaking.jpg", "career-readiness.jpg"],
};

const src = readFileSync(FILE, "utf8");
const lines = src.split("\n");
const doc = JSON.parse(src);

/** Locate the line index of `"id": "<skillId>",` inside a club's skills list. */
function skillLine(clubSlug, skillId) {
  let clubLine = -1;
  lines.forEach((line, i) => {
    if (line.trim() === `"slug": "${clubSlug}",` || line.trim() === `"slug": "${clubSlug}"`) {
      clubLine = i;
    }
  });
  if (clubLine < 0) throw new Error(`club ${clubSlug} not found`);
  for (let i = clubLine; i < lines.length; i += 1) {
    if (lines[i].trim() === `"id": "${skillId}",`) return i;
  }
  throw new Error(`skill ${clubSlug}/${skillId} not found after its club`);
}

const inserts = [];
const report = [];

for (const club of doc.clubs) {
  for (const skill of club.skills) {
    const set =
      BY_CLUB_SKILL[`${club.slug}/${skill.id}`] ??
      (club.slug === "pulse" || club.slug === "prime" ? undefined : IMAGES[skill.id]);
    if (!set) continue;
    if ((skill.levels ?? []).length !== 3) continue;
    if (skill.levels.some((l) => l.image)) {
      report.push(`${club.slug}/${skill.id}: skipped (levels already have images)`);
      continue;
    }
    const start = skillLine(club.slug, skill.id);
    let seen = 0;
    for (let i = start + 1; i < lines.length && seen < 3; i += 1) {
      const line = lines[i];
      if (line.trim() !== '"requirements": [') continue;
      const indent = line.match(/^\s*/)[0];
      inserts.push({ line: i, text: `${indent}"image": ${JSON.stringify(IMG + set[seen])},` });
      seen += 1;
    }
    if (seen !== 3) throw new Error(`${club.slug}/${skill.id}: found ${seen} requirements keys`);
    report.push(`${club.slug}/${skill.id}: ${set.map((s) => s.split(".")[0]).join(", ")}`);
  }
}

inserts.sort((a, b) => b.line - a.line);
for (const ins of inserts) lines.splice(ins.line, 0, ins.text);
const out = lines.join("\n");
JSON.parse(out);

console.log(report.join("\n"));
console.log(`\n${inserts.length} level images inserted.`);
if (process.argv.includes("--write")) {
  writeFileSync(FILE, out);
  console.log("written");
} else {
  console.log("dry run — pass --write");
}
