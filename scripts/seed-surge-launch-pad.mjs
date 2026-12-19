/**
 * Emits the Supabase seed for the Surge Club Launch Pad skill: one upsert of the
 * nine-lesson config into public.club_skill_config, for club 'surge'.
 *
 * The lesson text is owned by the mobile bundle, so it is read from
 * mobile_app/src/constants/launch-pad-course.ts. Launch Pad is worked alone, so
 * it needs no pair rows and no engine change — the club skill RPCs already take
 * a club and a skill.
 *
 * Run from the backend repo (the mobile constant imports its types with
 * `import type`, which Node erases, so the "@/..." alias never resolves):
 *   node --experimental-strip-types scripts/seed-surge-launch-pad.mjs
 * Output: ../mobile_app/supabase/migrations/20260438_surge_launch_pad_content.sql
 * — review before applying.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const CLUB = "surge";
const SKILL = "surge_launch_pad";
const OUT = resolve("../mobile_app/supabase/migrations/20260438_surge_launch_pad_content.sql");

const { LAUNCH_PAD_CONFIG } = await import(
  "../../mobile_app/src/constants/launch-pad-course.ts"
);

const cfg = { ...LAUNCH_PAD_CONFIG, skill: SKILL, club: CLUB };

const tag = `cfg_${CLUB}_${SKILL}`;
const body = JSON.stringify(cfg);
if (body.includes(`$${tag}$`)) throw new Error(`dollar-quote collision in ${CLUB}/${SKILL}`);

const lessons = cfg.lessons ?? [];
const steps = lessons.reduce((n, l) => n + (l.steps?.length ?? 0), 0);

const sql = `-- Surge Club: Launch Pad content, generated from
-- mobile_app/src/constants/launch-pad-course.ts by
-- backend/scripts/seed-surge-launch-pad.mjs. Regenerate rather than hand-edit:
-- a lesson edit belongs in the source file, then re-run the script.
--
-- Launch Pad is a solo skill. It uses the same club skill engine as Pulse and
-- Prime, with p_club 'surge', and no pulse_skill_pairs rows, so every member
-- works their own plan and nothing is shared with a partner.

insert into public.club_skill_config (club, skill, config, updated_at)
values ('${CLUB}', '${SKILL}', \$${tag}$${body}\$${tag}$::jsonb, now())
on conflict (club, skill) do update set config = excluded.config, updated_at = now();

notify pgrst, 'reload schema';
`;

writeFileSync(OUT, sql, "utf-8");
console.log(`${CLUB}/${SKILL}: ${lessons.length} lessons, ${steps} steps`);
console.log(`wrote ${OUT} (${sql.length} bytes)`);
