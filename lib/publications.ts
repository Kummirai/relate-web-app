import { getDb } from "./mongodb";

const PUBLICATION_TTL_MS = 5 * 60 * 1000;
const publicationCache = new Map<string, { data: unknown; ts: number }>();

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = publicationCache.get(key);
  if (hit && Date.now() - hit.ts < PUBLICATION_TTL_MS) return hit.data as T;
  const data = await load();
  publicationCache.set(key, { data, ts: Date.now() });
  if (publicationCache.size > 200) publicationCache.clear();
  return data;
}

export function clearPublicationCache(): void {
  publicationCache.clear();
}

export type PubCursor = {
  _id?: unknown;
  id: string;
  kind: string;
  series?: string;
  clubSlug?: string;
  title?: string;
  issue?: string;
  month?: string;
  year?: number;
  cover?: string;
  summary?: string;
  tags?: string[];
  theme?: string;
  coverLines?: string[];
  season?: { label?: string; start?: string; end?: string; name?: string; year?: number };
  status?: string;
  blocks?: any[];
  weeks?: any[];
  publishedAt?: Date | null;
  updatedAt?: Date;
};

/** Public reads: drafts are never returned. */
export async function getPublication(id: string): Promise<PubCursor | null> {
  if (!id) return null;
  return cached(`pub:${id}`, async () => {
    const db = await getDb();
    const doc = await db.collection("publications").findOne({ id, status: "published" });
    return (doc as PubCursor | null) || null;
  });
}

export async function listPublications(opts: {
  club?: string;
  limit?: number;
} = {}): Promise<PubCursor[]> {
  const club = opts.club?.trim();
  const limit = opts.limit && opts.limit > 0 ? opts.limit : 100;
  return cached(`pubs:${club || "*"}:${limit}`, async () => {
    const query: Record<string, unknown> = { status: "published" };
    if (club) {
      if (club === "relate") query.clubSlug = { $exists: false };
      else query.clubSlug = club;
    }
    const db = await getDb();
    return (await db
      .collection("publications")
      .find(query)
      .sort({ publishedAt: -1 })
      .limit(limit)
      .project({ weeks: 0, blocks: 0, intro: 0 })
      .toArray()) as PubCursor[];
  });
}

export async function featuredPublications(limit = 3): Promise<PubCursor[]> {
  return listPublications({ limit });
}