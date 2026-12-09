/**
 * Scratch: serves the *unseeded* catalogue in scripts/skills-import.json from the
 * shape GET /api/skills returns, so the redesigned pages can be rendered locally
 * before the production seed runs. Not part of the deploy.
 *
 *   node scripts/scratch-skills-stub.mjs [port]
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const doc = JSON.parse(readFileSync(new URL("./skills-import.json", import.meta.url), "utf8"));
const ACCENTS = {
  sprout: ["#4CAF50", "#2E7D32"],
  "sprout-kids": ["#4CAF50", "#2E7D32"],
  "sprout-tweens": ["#4CAF50", "#2E7D32"],
  "sprout-teens": ["#4CAF50", "#2E7D32"],
  surge: ["#FF6B00", "#C2410C"],
  pulse: ["#00B4D8", "#0284C7"],
  prime: ["#6C2BD9", "#4A148C"],
  anchor: ["#2E7D32", "#1B5E20"],
  spark: ["#E8A2B6", "#B0567A"],
  synergy: ["#8A9A5B", "#5F6B3B"],
};

const port = Number(process.argv[2] || 3999);

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const club = doc.clubs.find((c) => c.slug === url.searchParams.get("club"));
  if (!club || url.pathname !== "/api/skills") {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "stub: unknown club" }));
    return;
  }
  const [color, colorDark] = ACCENTS[club.slug] ?? ["#13c5dd", "#0a7e99"];
  const levelMap = new Map();
  const skills = [];
  for (const skill of club.skills) {
    for (const level of skill.levels ?? []) {
      levelMap.set(level.id, {
        id: level.id,
        name: level.name,
        description: level.description,
        color: level.color,
        colorDark: level.colorDark,
        order: level.levelNumber,
      });
    }
    skills.push({
      id: skill.id,
      name: skill.name,
      clubSlug: club.slug,
      description: skill.description,
      icon: skill.icon,
      image: skill.image,
      type: skill.type,
      output: skill.output,
      detail: skill.detail,
      modules: skill.modules,
      levelId: skill.levels?.[0]?.id ?? "",
      requirements: skill.levels?.[0]?.requirements ?? [],
      levels: (skill.levels ?? []).map((level) => ({
        id: level.id,
        name: level.name,
        levelNumber: level.levelNumber,
        color: level.color,
        colorDark: level.colorDark,
        description: level.description,
        image: level.image,
        requirements: level.requirements,
      })),
    });
  }
  const levels = [...levelMap.values()].sort((a, b) => a.order - b.order);
  res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
  res.end(
    JSON.stringify({
      club: { slug: club.slug, name: club.name, color, colorDark },
      clubSlug: club.slug,
      clubName: club.name,
      clubColor: color,
      clubColorDark: colorDark,
      levels,
      skills,
      skillCount: skills.length,
    }),
  );
});

server.listen(port, "127.0.0.1", () => console.log(`skills stub on http://127.0.0.1:${port}`));
