/**
 * Club catalog — the public club registry (the docs under /api/clubs).
 *
 * Seeded from the app-side club constants by scripts/seed-clubs.mjs; reads go
 * through here so every route serves the same serialized shape. Clubs are
 * content, not user data: reads are unauthenticated and cached by the caller.
 */

const CLUB_COLLECTION = "clubs";
const CLUB_TTL_MS = 5 * 60 * 1000;
const clubCache = new Map<string, { data: unknown; ts: number }>();

export function clearClubCache(): void {
  clubCache.clear();
}

export type ClubProgram = {
  name: string;
  pillar?: "Shift" | "Sanctuary" | "Connect";
  blurb: string;
  detail: string;
  helpFields?: { key: string; label: string; placeholder?: string; multiline?: boolean }[];
  image?: string;
};

export type ClubDoc = {
  slug: string;
  name: string;
  group: string;
  ageRange: string;
  parentSlug?: string;
  tagline: string;
  description: string;
  mission?: string;
  vision?: string;
  pillarLabels?: Record<string, string>;
  color: string;
  colorDark: string;
  icon?: string;
  heroImage?: string;
  whatsappGroupLink: string;
  registrationFields: { key: string; label: string; placeholder?: string; multiline?: boolean }[];
  programs: ClubProgram[];
};

export async function ensureClubIndexes(_db: any) {}

/** Strip Mongo identity fields so clients only ever see the stable slug. */
export function serializeClub(doc: any): ClubDoc {
  const { _id, createdAt, updatedAt, ...rest } = doc ?? {};
  void _id;
  void createdAt;
  void updatedAt;
  return rest as ClubDoc;
}

/** Every club, age classes included, in catalog order. */
export async function listAllClubs(db: any): Promise<ClubDoc[]> {
  const hit = clubCache.get("all");
  if (hit && Date.now() - hit.ts < CLUB_TTL_MS) return hit.data as ClubDoc[];
  await ensureClubIndexes(db);
  const docs = await db.collection(CLUB_COLLECTION).find({}).toArray();
  const data = docs.map(serializeClub);
  clubCache.set("all", { data, ts: Date.now() });
  return data;
}

export async function getClubDoc(db: any, slug: string): Promise<ClubDoc | null> {
  const key = `club:${slug}`;
  const hit = clubCache.get(key);
  if (hit && Date.now() - hit.ts < CLUB_TTL_MS) return hit.data as ClubDoc | null;
  await ensureClubIndexes(db);
  const doc = await db.collection(CLUB_COLLECTION).findOne({ slug });
  if (!doc) return null;
  const data = serializeClub(doc);
  clubCache.set(key, { data, ts: Date.now() });
  if (clubCache.size > 100) clubCache.clear();
  return data;
}
