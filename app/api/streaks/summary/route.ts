import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/community-auth";
import { supabaseRpc } from "@/lib/supabase-rpc";
import { withCpuTiming } from "@/lib/api-timing";

type SummaryData = {
  streaks: Record<string, unknown>;
};

/**
 * The streak map under its `data.streaks` wrapper, which is the shape released
 * builds poll. A published row is one indexed read, so it is served straight
 * rather than through a minute of server-side cache that would show a stale
 * streak just after a member ticked a prayer.
 */
async function handleGet(request: NextRequest) {
  const empty: SummaryData = { streaks: {} };
  try {
    const userId = await resolveUser(request);
    if (!userId) {
      return NextResponse.json({ data: empty });
    }
    const days = await supabaseRpc<Record<string, unknown> | null>("streak_days_get", {}, userId);
    return NextResponse.json({
      data: { streaks: days && typeof days === "object" ? days : {} },
    });
  } catch {
    return NextResponse.json({ data: empty });
  }
}

export const GET = withCpuTiming("streaks/summary.GET", handleGet);
