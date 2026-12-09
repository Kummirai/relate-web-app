/**
 * Splits every remaining Relate skill into three levels, each with its own
 * artwork, and rewrites only the targeted "levels" regions in
 * scripts/skills-import.json (the file has hand-formatted inline arrays, so a
 * full re-serialise would churn it).
 *
 * Requirement objects are moved verbatim — no text is edited or invented here.
 * Run: node scripts/scratch-level-splits.mjs [--write]
 */
import { readFileSync, writeFileSync } from "node:fs";

const FILE = new URL("./skills-import.json", import.meta.url);
const IMG = "https://relateworld.org/images/skills/";

const RAMPS = {
  surge: [["#3B82F6", "#1E40AF"], ["#60A5FA", "#1E3A8A"], ["#93C5FD", "#2563EB"]],
  pulse: [["#00B4D8", "#0284C7"], ["#22D3EE", "#0E7490"], ["#5EEAD4", "#134E4A"]],
  prime: [["#6C2BD9", "#4A148C"], ["#8B5CF6", "#5B21B6"], ["#A855F7", "#6D28D9"]],
  anchor: [["#10B981", "#065F46"], ["#34D399", "#064E3B"], ["#6EE7B7", "#065F46"]],
  spark: [["#EC4899", "#9D174D"], ["#F472B6", "#831843"], ["#F9A8D4", "#9D174D"]],
  synergy: [["#6366F1", "#312E81"], ["#818CF8", "#3730A3"], ["#A5B4FC", "#4338CA"]],
};

/** slices index into the skill's requirements, flattened in level order. */
const SPEC = {
  surge_01_money_mastery: {
    names: ["Learning", "Planning", "Launch"],
    slices: [[0, 1], [2], [3]],
    descs: [
      "Learn the core skills — tracked module by module.",
      "Price what is coming: courses and certifications listed, tuition projected, withdrawal rules known.",
      "Run it for real: earnings routed, the budget updated monthly, actual compared to plan.",
    ],
    images: ["smart-saver.jpg", "goal-setting.jpg", "entrepreneurship.jpg"],
  },
  pulse_three_year_vision: {
    skillImage: "goal-setting.jpg",
    slices: [[0], [1], [2, 3]],
    descs: [
      "Say it in your own words: a three-year vision and three or four words to steer by.",
      "One number, one date: a measurable goal tied to a guiding word, saved with a 36-month target.",
      "Do it with witnesses: two accountability partners linked, progress recorded and reviewed.",
    ],
    images: ["goal-setting.jpg", "smart-saver-master.jpg", "networking.jpg"],
  },
  prime_three_year_vision: {
    skillImage: "goal-setting.jpg",
    slices: [[0], [1], [2, 3]],
    descs: [
      "Say it in your own words: a three-year vision and three or four words to steer by.",
      "One number, one date: a measurable goal tied to a guiding word, saved with a 36-month target.",
      "Do it with witnesses: two accountability partners linked, progress recorded and reviewed.",
    ],
    images: ["goal-setting.jpg", "smart-saver-master.jpg", "networking.jpg"],
  },
  "budgeting-anchor": {
    slices: [[0], [1], [2]],
    descs: [
      "Know where the money goes: thirty days tracked, needs split from wants, two gaps found.",
      "Plan around one income: every source listed, a cash-flow plan, room for irregular pay.",
      "Attack the debt: minimums listed, one payoff method chosen, extra payments for three months.",
    ],
    images: ["budgeting-anchor.jpg", "budgeting.jpg", "financial-literacy.jpg"],
  },
  "financial-planning-anchor": {
    slices: [[0, 1], [2, 3], [4, 5]],
    descs: [
      "Build the safety net first: three months of expenses set aside, cover chosen on purpose.",
      "Put names and dates on the money: three goals ranked, education costs priced.",
      "Get it written down: withholdings checked, a will, a guardian, documents stored safely.",
    ],
    images: ["financial-planning-anchor.jpg", "goal-setting.jpg", "financial-strategist.jpg"],
  },
  "cv-job-search": {
    slices: [[0], [1], [2]],
    descs: [
      "One page that tells the story: transferable skills up front, tailored to the advert.",
      "Say the unsaid: a letter for one real job, the gap explained, one achievement proved.",
      "Walk in ready: five questions practised, the company researched, dressed for the room.",
    ],
    images: ["cv-job-search.jpg", "cv-writing.jpg", "interview-skills.jpg"],
  },
  "time-management": {
    slices: [[0], [1], [2]],
    descs: [
      "Decide what matters: the matrix used daily, the top three done, the week reviewed.",
      "Give the day a shape: time blocked with buffers, one low-priority ask declined.",
      "Protect deep work: two distraction-free hours, Pomodoro running, time actually tracked.",
    ],
    images: ["time-management.jpg", "productivity-master.jpg", "study-skills.jpg"],
  },
  "cooking-on-a-budget": {
    slices: [[0], [1], [2]],
    descs: [
      "Five dinners for R200: plan the week, write the list, shop from the list.",
      "Cook from scratch: three staple meals, leftovers reused, nutrition labels read.",
      "Cook once, eat many times: a batch frozen, dated and reheated safely.",
    ],
    images: ["cooking-on-a-budget.jpg", "cooking.jpg", "home-management.jpg"],
  },
  "first-aid-anchor": {
    slices: [[0, 1], [2, 3], [4, 5]],
    descs: [
      "The two that save lives first: hands-only CPR done properly, a wound cleaned and dressed.",
      "Handle the scene: safety checked, help called with clear info, bandages that hold.",
      "Beyond the basics: burns and fractures stabilised, a stocked kit you maintain.",
    ],
    images: ["first-aid-anchor.jpg", "first-responder.jpg", "first-aid.jpg"],
  },
  "counselling-basics": {
    slices: [[0], [1], [2]],
    descs: [
      "Listen without fixing: ten uninterrupted minutes, feelings reflected back.",
      "Draw the line kindly: three personal boundaries named, one said out loud.",
      "Know when it is more than you: three local services, a handout, a clean referral.",
    ],
    images: ["counselling-basics.jpg", "conflict-resolution.jpg", "communication.jpg"],
  },
  "digital-skills-anchor": {
    slices: [[0, 1], [2, 3], [4, 5]],
    descs: [
      "Secure and share: strong passwords with 2FA, files and folders that collaborate properly.",
      "Run work remotely: meetings that move, boards that track a project to done.",
      "Make the tools work for you: data turned into a one-page insight, then automated.",
    ],
    images: ["digital-skills-anchor.jpg", "digital-skills.jpg", "ms-office.jpg"],
  },
  "faith-resilience": {
    slices: [[0, 1], [2, 3], [4, 5]],
    descs: [
      "Stay in the word: daily prayer, scripture read and memorised, a study you belong to.",
      "Faith with people: weekly service, a small group, one place you serve.",
      "Hold the line: hardship remembered, hope written down, a mission that shapes the week.",
    ],
    images: ["faith-resilience.jpg", "faith-together.jpg", "faith-foundations.jpg"],
  },
  "intimacy-connection": {
    slices: [[0, 1], [2, 3], [4, 5]],
    descs: [
      "Closeness as a habit: thoughts shared daily, affection initiated, needs spoken openly.",
      "Time that counts: one uninterrupted hour, one thing done together, phones down.",
      "Go deeper: a fear shared, one relationship habit built, romance planned on purpose.",
    ],
    images: ["intimacy-connection.webp", "intimacy-connection.jpg", "conflict-resolution.jpg"],
  },
  "advanced-communication": {
    slices: [[0, 1], [2, 3], [4, 5]],
    descs: [
      "Talk without the fight: ten minutes of real dialogue, hard conversations prepared and calm.",
      "Trade it well: feedback given and taken, a case made with logic and feeling.",
      "In front of people: present as a couple, negotiate the big decisions to agreement.",
    ],
    images: ["advanced-communication.jpg", "communication.jpg", "public-speaking.jpg"],
  },
  "conflict-resolution-synergy": {
    slices: [[0, 1], [2, 3], [4, 5]],
    descs: [
      "Catch it early: triggers named out loud, repair offered inside twenty-four hours.",
      "Step in for others: mediate a dispute, spot the cycle you are both stuck in.",
      "Make it count: conflict turned into growth, then taught to someone else.",
    ],
    images: ["conflict-resolution-synergy.jpg", "conflict-resolution.jpg", "mentoring.jpg"],
  },
  "investing-synergy": {
    slices: [[0, 1], [2, 3], [4, 5]],
    descs: [
      "Understand the market you are in: how prices move, risk spread across asset classes.",
      "Value before you buy: fundamentals compared, capital protected with a real plan.",
      "Own the portfolio: diversified holdings built, tax drag cut down.",
    ],
    images: ["investing-synergy.jpg", "investing.jpg", "investing-basics.jpg"],
  },
  "parenting-teens": {
    slices: [[0, 1], [2, 3], [4, 5]],
    descs: [
      "Know the teenage brain: connect first, argue less, expectations made clear.",
      "Rules that hold: boundaries set and kept, influence used instead of control.",
      "Toward the exit: crises handled calmly, teens prepared to stand alone.",
    ],
    images: ["parenting-teens.jpg", "communication.jpg", "career-readiness.jpg"],
  },
  "marriage-enrichment": {
    slices: [[0, 1], [2, 3], [4, 5]],
    descs: [
      "Keep the main thing close: time protected, closeness nurtured, laughter planned.",
      "Enjoy each other: fun on the calendar, memories made, a shared vision written.",
      "Build past yourselves: serve together, leave something that outlasts the two of you.",
    ],
    images: ["marriage-enrichment.jpg", "intimacy-connection.jpg", "mentoring-couples.jpg"],
  },
  "leadership-synergy": {
    slices: [[0, 1], [2, 3], [4, 5]],
    descs: [
      "Lead yourself first: SMART goals written and tracked, priorities run on a framework.",
      "Read the room: emotions managed, tasks handed over and followed up.",
      "Deliver with people: peer disputes mediated, a small project shipped on time.",
    ],
    images: ["leadership-synergy.jpg", "leadership.jpg", "leadership-prime.jpg"],
  },
  "health-wellness-synergy": {
    slices: [[0, 1], [2, 3], [4, 5]],
    descs: [
      "Cover the basics: activity met, meals planned and tracked, sleep made consistent.",
      "Lower the load: daily resilience habits, boundaries that actually hold.",
      "Stay ahead of it: work-life limits kept, check-ups booked before you need them.",
    ],
    images: ["health-wellness-synergy.jpg", "health-wellness.jpg", "life-saver.jpg"],
  },
  "faith-legacy": {
    slices: [[0, 1], [2, 3], [4, 5]],
    descs: [
      "A home that prays: prayer together daily, scripture read and discussed.",
      "Worship and values: serving together, values defined and actually taught.",
      "Leave it behind: traditions that stick, generosity built into the family.",
    ],
    images: ["faith-legacy.jpg", "faith-foundations.jpg", "faith-together.jpg"],
  },
  "mentoring-couples": {
    slices: [[0], [1], [2]],
    descs: [
      "Show up regularly: a standing meeting with the couple you are mentoring.",
      "Pass on what you learned: lessons shared, goals helped into shape.",
      "Be useful in the hard weeks: practical help and emotional backup.",
    ],
    images: ["mentoring-couples.jpg", "mentoring-prime.jpg", "mentoring.jpg"],
  },
};

const src = readFileSync(FILE, "utf8");
const doc = JSON.parse(src);

/** Index every skill object in the text: id -> { start, end } of its braces. */
function skillSpans(text) {
  const spans = [];
  const open = [];
  let inStr = false;
  let esc = false;
  for (let j = 0; j < text.length; j += 1) {
    const ch = text[j];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") open.push(j);
    else if (ch === "}") {
      const start = open.pop();
      if (start === undefined) continue;
      const m = text.slice(start, j + 1).match(/^\{\s*\n?\s*"id":\s*"([^"]+)"/);
      if (m) spans.push({ id: m[1], start, end: j });
    }
  }
  return spans;
}

/** Find the [start,end] of the value after `"levels":` inside a span. */
function levelsRegion(text, start, end) {
  const key = text.indexOf('"levels"', start);
  if (key < 0 || key > end) return null;
  const open = text.indexOf("[", key);
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let j = open; j <= end; j += 1) {
    const ch = text[j];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "[" || ch === "{") depth += 1;
    else if (ch === "]" || ch === "}") {
      depth -= 1;
      if (depth === 0) return { open, close: j };
    }
  }
  throw new Error("unbalanced levels array");
}

const spans = skillSpans(src);
const edits = [];
const report = [];

for (const club of doc.clubs) {
  for (const skill of club.skills) {
    const spec = SPEC[skill.id];
    if (!spec) continue;
    const matches = spans.filter((s) => s.id === skill.id);
    if (matches.length !== 1) {
      throw new Error(`${skill.id}: expected 1 text span, found ${matches.length}`);
    }
    const { start, end } = matches[0];
    const flat = (skill.levels ?? []).flatMap((l) => l.requirements ?? []);
    const used = spec.slices.flat();
    if (used.length !== flat.length || new Set(used).size !== flat.length) {
      throw new Error(
        `${skill.id}: slices cover ${used.length} of ${flat.length} requirements`,
      );
    }
    if (spec.slices.length !== 3) throw new Error(`${skill.id}: needs exactly 3 slices`);
    const ramp = RAMPS[club.slug];
    const levels = spec.slices.map((slice, i) => ({
      id: String(i + 1),
      name: spec.names?.[i] ?? `Level ${i + 1}`,
      levelNumber: i + 1,
      color: ramp[i][0],
      colorDark: ramp[i][1],
      description: spec.descs[i],
      image: IMG + spec.images[i],
      requirements: slice.map((idx) => flat[idx]),
    }));

    const region = levelsRegion(src, start, end);
    if (!region) throw new Error(`${skill.id}: no levels array found in text`);
    const indent = " ".repeat(
      (src.slice(0, region.open).split("\n").pop().match(/^\s*/)[0] ?? "").length,
    );
    let block = JSON.stringify(levels, null, 2)
      .split("\n")
      .map((line, n) => (n === 0 ? line : indent + line))
      .join("\n");

    edits.push({ start: region.open, end: region.close, text: block });
    if (spec.skillImage && !skill.image) {
      const after = src.slice(region.close + 1);
      const tail = after.replace(/^\s*/, "");
      const imageLine = `${indent}"image": ${JSON.stringify(IMG + spec.skillImage)}`;
      if (tail.startsWith("}")) {
        // "levels" is the skill's last key — append the image after it.
        edits.push({
          start: region.close + 1,
          end: region.close + 1,
          text: `,\n${imageLine}`,
          insert: true,
        });
      } else if (tail.startsWith(",")) {
        const comma = region.close + 1 + (after.match(/^[^{]*,/) ?? [""])[0].length;
        edits.push({
          start: comma,
          end: comma,
          text: `\n${imageLine},`,
          insert: true,
        });
      } else {
        throw new Error(`${skill.id}: unexpected shape after levels array`);
      }
    }
    report.push(
      `${club.slug}/${skill.id}: ${skill.levels.length} -> 3 levels (${levels
        .map((l) => l.requirements.length)
        .join("/")})`,
    );
  }
}

edits.sort((a, b) => b.start - a.start);
let out = src;
for (const e of edits) {
  out = out.slice(0, e.start) + e.text + out.slice(e.end + (e.insert ? 0 : 1));
}

const parsed = JSON.parse(out);
const flatText = (d) =>
  d.clubs
    .flatMap((c) => c.skills)
    .flatMap((s) => (s.levels ?? []).flatMap((l) => l.requirements ?? []))
    .map((r) => `${r.text}|${(r.criteria ?? []).join("~")}`)
    .sort()
    .join("\n");
if (flatText(doc) !== flatText(parsed)) {
  throw new Error("requirement text changed — aborting");
}

console.log(report.join("\n"));
console.log(`\n${edits.filter((e) => !e.insert).length} level blocks, ${edits.filter((e) => e.insert).length} skill images.`);
if (process.argv.includes("--write")) {
  writeFileSync(FILE, out);
  console.log("written");
} else {
  console.log("dry run — pass --write");
}
