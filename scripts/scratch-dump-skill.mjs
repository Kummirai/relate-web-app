import { readFileSync } from "node:fs";

const doc = JSON.parse(readFileSync(new URL("./skills-import.json", import.meta.url), "utf8"));
const want = process.argv.slice(2);

for (const club of doc.clubs ?? []) {
  for (const skill of club.skills ?? []) {
    if (want.length && !want.some((w) => skill.id === w || skill.id.endsWith(w))) continue;
    console.log(`\n===== ${club.slug} / ${skill.id}  (image: ${skill.image ?? "none"})`);
    for (const lvl of skill.levels ?? []) {
      console.log(`  [level ${lvl.id} / number ${lvl.levelNumber}] "${lvl.name}" color=${lvl.color} dark=${lvl.colorDark}`);
      console.log(`     desc: ${lvl.description ?? "-"}`);
      (lvl.requirements ?? []).forEach((r, i) => {
        console.log(`     ${i + 1}. ${r.text}`);
        (r.criteria ?? []).forEach((c) => console.log(`         - ${c}`));
      });
    }
  }
}
