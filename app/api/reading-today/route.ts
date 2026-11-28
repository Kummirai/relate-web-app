import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import {
  publicError,
  publicJson,
  publicOptions,
  publicTooMany,
} from "@/lib/public-api/render";
import { rateLimit, rateLimitHeaders } from "@/lib/public-api/rate-limit";
import { clientIp } from "@/lib/public-api/request";

/**
 * GET /api/reading-today?tag=RELATE&date=2026-09-12
 * Finds the day to open for a club's guided reading: exact date first, then
 * the next upcoming day, then the first day of the guide. Returns a compact
 * { slug, week, day, date } target so callers can deep-link straight into a
 * day without shipping every guide's weeks.
 */
type Target = { slug: string; week: number; day: number; date: string };

/** Day-long cache keyed by (tag, date) so repeat hits for the same day
 * don't re-loop every publication's weeks → days in JavaScript. */
const readingTodayCache = new Map<string, { data: Target | null; ts: number }>();
const READING_TODAY_TTL_MS = 24 * 60 * 60 * 1000;
const READING_TODAY_MAX_AGE = 24 * 60 * 60;
const READING_TODAY_IMPLICIT_MAX_AGE = 300;

export async function GET(request: NextRequest) {
  try {
    const rl = rateLimit(`reading-today:${clientIp(request)}`);
    if (!rl.ok) {
      return publicTooMany();
    }

    const params = request.nextUrl.searchParams;
    const tag = (params.get("tag") || "RELATE").toUpperCase().slice(0, 30);
    const explicitDate = params.get("date");
    const date = explicitDate || todayKey();
    const maxAge = explicitDate ? READING_TODAY_MAX_AGE : READING_TODAY_IMPLICIT_MAX_AGE;

    const cacheKey = `${tag}:${date}`;
    const now = Date.now();
    const cached = readingTodayCache.get(cacheKey);
    if (cached && now - cached.ts < READING_TODAY_TTL_MS) {
      const target = cached.data;
      return publicJson(
        target ? { found: true, ...target } : { found: false },
        { maxAge, headers: rateLimitHeaders(rl) },
      );
    }

    const db = await getDb();
    const pubs = await db
      .collection("publications")
      .find({ status: "published", kind: "magazine", tags: tag })
      .sort({ publishedAt: -1 })
      .project({ weeks: 1, id: 1 })
      .toArray();

    let exact: Target | undefined;
    let next: Target | undefined;
    let first: Target | undefined;
    for (const p of pubs) {
      const weeks: unknown = p.weeks;
      if (!Array.isArray(weeks)) continue;
      for (let w = 0; w < weeks.length; w++) {
        const days: unknown = (weeks[w] as { days?: unknown }).days;
        if (!Array.isArray(days)) continue;
        for (let d = 0; d < days.length; d++) {
          const dayDate: unknown = (days[d] as { date?: unknown }).date;
          if (typeof dayDate !== "string") continue;
          if (!first) first = { slug: p.id as string, week: w, day: d, date: dayDate };
          if (dayDate === date) exact = { slug: p.id as string, week: w, day: d, date: dayDate };
          if (!next && dayDate > date) next = { slug: p.id as string, week: w, day: d, date: dayDate };
        }
      }
    }

    const target = (exact || next || first) ?? null;
    readingTodayCache.set(cacheKey, { data: target, ts: now });
    if (readingTodayCache.size > 500) readingTodayCache.clear();
    return publicJson(target ? { found: true, ...target } : { found: false }, {
      maxAge: READING_TODAY_MAX_AGE,
      headers: rateLimitHeaders(rl),
    });
  } catch (error) {
    console.error("GET /api/reading-today failed", error);
    return publicError();
  }
}

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export { publicOptions as OPTIONS };