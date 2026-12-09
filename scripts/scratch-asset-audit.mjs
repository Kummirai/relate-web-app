import { readFileSync, readdirSync } from "node:fs";

const dir = new URL("../../web_app/public/images/skills/", import.meta.url);
const files = readdirSync(dir).filter((f) => /\.(jpg|webp|png)$/.test(f));
const credits = JSON.parse(readFileSync(new URL("CREDITS.json", dir), "utf8"));
const catalogue = readFileSync(new URL("./skills-import.json", import.meta.url), "utf8");

const used = new Set([...catalogue.matchAll(/images\/skills\/([^"]+)/g)].map((m) => m[1]));

const check = process.argv.includes("--live");
const results = [];
for (const f of files) {
  let live = "-";
  if (check) {
    try {
      const r = await fetch(`https://relateworld.org/images/skills/${f}`, { method: "HEAD" });
      const ct = r.headers.get("content-type") || "";
      live = ct.startsWith("image/") ? "OK" : `NOT-IMAGE(${r.status} ${ct})`;
    } catch (e) {
      live = `ERR ${e.message}`;
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  results.push({
    file: f,
    used: used.has(f) ? "used" : "free",
    credit: credits[f.replace(/\.[a-z]+$/, "")] ? "Y" : "N",
    live,
  });
}
const pad = (s, n) => s + " ".repeat(Math.max(0, n - s.length));
for (const r of results) console.log(`${pad(r.file, 34)} ${pad(r.used, 6)} credit=${r.credit} ${r.live}`);
console.log(`\nfree=${results.filter((r) => r.used === "free").length} used=${results.filter((r) => r.used === "used").length} noCredit=${results.filter((r) => r.credit === "N").length}`);
if (check) console.log(`notLive=${results.filter((r) => r.live !== "OK").map((r) => r.file).join(", ") || "none"}`);
