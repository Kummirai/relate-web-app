export type SkillCard = {
  id: string;
  name: string;
  clubSlug: string;
  type?: "Compulsory" | "Elective";
  levelId: string;
};

export type TeamCard = {
  id: string;
  clubSlug: string;
  sport: string;
  name: string;
  initials: string;
  tagline: string;
  logo: string;
};

export type MyTeams = {
  teams: TeamCard[];
  clubSlug: string | null;
  teamId: string | null;
};

const SKILL_CARDS_TTL_MS = 5 * 60 * 1000;
const SKILL_CARDS_MAX = 32;
const skillCardsCache = new Map<string, { data: SkillCard[]; ts: number }>();

const TEAMS_MINE_TTL_MS = 30 * 1000;
const TEAMS_MINE_MAX = 64;
const teamsMineCache = new Map<string, { data: MyTeams; ts: number }>();

export async function cachedSkillCards(
  clubSlug: string,
  load: () => Promise<SkillCard[]>,
): Promise<SkillCard[]> {
  const hit = skillCardsCache.get(clubSlug);
  if (hit && Date.now() - hit.ts < SKILL_CARDS_TTL_MS) return hit.data;
  const data = await load();
  skillCardsCache.set(clubSlug, { data, ts: Date.now() });
  if (skillCardsCache.size > SKILL_CARDS_MAX) {
    const oldest = skillCardsCache.keys().next().value;
    if (oldest) skillCardsCache.delete(oldest);
  }
  return data;
}

export function clearSkillCardsCache(clubSlug?: string): void {
  if (!clubSlug) {
    skillCardsCache.clear();
    return;
  }
  skillCardsCache.delete(clubSlug);
}

export async function cachedTeamsMine(
  userId: string,
  load: () => Promise<MyTeams>,
): Promise<MyTeams> {
  const hit = teamsMineCache.get(userId);
  if (hit && Date.now() - hit.ts < TEAMS_MINE_TTL_MS) return hit.data;
  const data = await load();
  teamsMineCache.set(userId, { data, ts: Date.now() });
  if (teamsMineCache.size > TEAMS_MINE_MAX) {
    const oldest = teamsMineCache.keys().next().value;
    if (oldest) teamsMineCache.delete(oldest);
  }
  return data;
}

export function clearTeamsMineCache(userId?: string): void {
  if (!userId) {
    teamsMineCache.clear();
    return;
  }
  teamsMineCache.delete(userId);
}
