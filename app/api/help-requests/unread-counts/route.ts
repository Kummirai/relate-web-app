import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveMember } from "@/lib/community-auth";
import { withCpuTiming } from "@/lib/api-timing";
import { getHelpUnreadCounts } from "@/lib/unread";

// Per-user cache for unread counts (30s TTL). Avoids running the
// aggregation pipeline on every push receipt / app resume.
const unreadCache = new Map<string, { data: { userUnread: number; adminUnread: number }; ts: number }>();
const UNREAD_TTL = 30_000; // 30 seconds

async function handleGet(request: NextRequest) {
  try {
    const member = await resolveMember(request);
    if (!member) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Serve from cache if fresh enough.
    const cached = unreadCache.get(member.id);
    if (cached && Date.now() - cached.ts < UNREAD_TTL) {
      return NextResponse.json({ data: cached.data });
    }

    const db = await getDb();
    const data = await getHelpUnreadCounts(db, member.id, member.role === "admin");
    unreadCache.set(member.id, { data, ts: Date.now() });

    return NextResponse.json({ data });
  } catch {
    return NextResponse.json({ error: "Failed to fetch unread counts" }, { status: 500 });
  }
}

export const GET = withCpuTiming("help-requests/unread-counts.GET", handleGet);
