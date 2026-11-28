/**
 * Sports catalog — teams, squads, position slots and fixtures.
 *
 * One document in `sports_config` (id "default") because the pieces are one
 * coherent config: a team without its squad/slot rules is not useful. Seeded
 * from the web app's squad constants by scripts/seed-sports.mjs.
 */

const SPORTS_COLLECTION = "sports_config";
const SPORTS_DOC_ID = "default";
const SPORTS_TTL_MS = 5 * 60 * 1000;
let sportsConfigCache: { data: SportsConfig; ts: number } | null = null;

export function clearSportsCache(): void {
  sportsConfigCache = null;
}

export type SportsConfig = {
  director?: { name: string; role: string };
  sports?: string[];
  teams?: unknown[];
  positionSlots?: Record<string, unknown>;
  squadSize?: Record<string, number>;
  maxPerPosition?: number;
  squads?: Record<string, unknown>;
};

export async function ensureSportsIndexes(_db: any) {}

export async function getSportsConfig(db: any): Promise<SportsConfig | null> {
  if (sportsConfigCache && Date.now() - sportsConfigCache.ts < SPORTS_TTL_MS) {
    return sportsConfigCache.data;
  }
  await ensureSportsIndexes(db);
  const doc = await db.collection(SPORTS_COLLECTION).findOne({ id: SPORTS_DOC_ID });
  if (!doc) return null;
  const { _id, id, createdAt, updatedAt, ...rest } = doc;
  void _id;
  void id;
  void createdAt;
  void updatedAt;
  const data = rest as SportsConfig;
  sportsConfigCache = { data, ts: Date.now() };
  return data;
}
