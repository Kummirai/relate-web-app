import { readFileSync } from "node:fs";

const doc = JSON.parse(readFileSync(new URL("./skills-import.json", import.meta.url), "utf8"));

for (const club of doc.clubs ?? []) {
  console.log(`\n## ${club.slug}`);
  for (const skill of club.skills ?? []) {
    const levels = skill.levels ?? [];
    const shape = levels
      .map((l) => `${l.id}/${l.levelNumber}:${l.name}(${(l.requirements ?? []).length}r/${(l.requirements ?? []).reduce((n, r) => n + (r.criteria ?? []).length, 0)}c)`)
      .join(" | ");
    console.log(`${skill.id}  levels=${levels.length}  img=${skill.image ? "Y" : "N"}  ${shape}`);
  }
}
