import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import { withCpuTiming } from "@/lib/api-timing";

/**
 * Prayer streak days, stored in Supabase `user_streaks` as one jsonb map.
 *
 * The map keeps the shape the phone holds in memory — `YYYY-MM-DD` to the six
 * prayer flags plus an optional `readBible` — so the streak maths stays on the
 * device and only the storage moved. Writes merge per day, so a second phone
 * cannot erase days it never saw.
 */

async function handleGet(request: NextRequest) {
  try {
    const userId = await resolveUser(request);
    if (!userId) {
      return NextResponse.json({ data: {} });
    }
    const days = await supabaseRpc<Record<string, unknown> | null>("streak_days_get", {}, userId);
    return NextResponse.json({ data: days || {} });
  } catch {
    return NextResponse.json({ data: {} });
  }
}

async function handlePut(request: NextRequest) {
  try {
    const userId = await resolveUser(request);
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { streaks } = await request.json();
    if (!streaks || typeof streaks !== "object" || Array.isArray(streaks)) {
      return NextResponse.json({ error: "streaks object required" }, { status: 400 });
    }
    await supabaseRpc("streak_days_save", { p_days: streaks }, userId);
    return NextResponse.json({ success: true });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to save streaks");
  }
}

export const GET = withCpuTiming("streaks.GET", handleGet);
export const PUT = withCpuTiming("streaks.PUT", handlePut);
