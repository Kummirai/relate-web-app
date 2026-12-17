import { NextRequest, NextResponse } from "next/server";
import { resolveSession } from "@/lib/community-auth";
import { supabaseRpc } from "@/lib/supabase-rpc";

type FeedRow = {
  _id: string;
  type: string;
  section: string | null;
  itemId: string | null;
  itemTitle: string | null;
  details: Record<string, unknown> | null;
  actorName: string | null;
  actorEmail: string | null;
  createdAt: string | null;
};

/**
 * The member's own "what happened to me" feed, read from Supabase
 * `user_activity`. Actor names come from the profiles row, and a read that fails
 * is an empty feed rather than an error screen — the tab is decorative.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await resolveSession(request);
    if (!user) return NextResponse.json({ data: [] });

    const url = new URL(request.url);
    const parsed = parseInt(url.searchParams.get("limit") || "50", 10);
    const limit = Number.isFinite(parsed) ? Math.min(parsed, 100) : 50;

    const rows = await supabaseRpc<FeedRow[]>("activity_feed", { p_limit: limit }, user.id);
    return NextResponse.json({ data: Array.isArray(rows) ? rows : [] });
  } catch {
    return NextResponse.json({ data: [] });
  }
}
