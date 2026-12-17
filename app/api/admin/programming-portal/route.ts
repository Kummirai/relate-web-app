import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/community-auth";
import { createNotification } from "@/lib/inapp-notify";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";

/**
 * Instructor approval for the Sprout Tweens programming portal.
 *
 * Blueprint §4: students never tick their own milestones — an admin reviews
 * the capstone and approves each milestone here, which unlocks the next
 * curriculum pages on the student's portal.
 *
 * The roster, the milestone key rules and the XP total all live in Supabase
 * (`portal_admin_list` / `portal_admin_approve`), so an approval and the number
 * it is worth cannot disagree with what the student's own card shows.
 */

export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin)
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const data = await supabaseRpc<unknown[]>("portal_admin_list", {
      p_limit: 500,
    }, admin.id);

    return NextResponse.json({ data: Array.isArray(data) ? data : [] });
  } catch (e) {
    return rpcFailureResponse(e, "Failed to load portal progress");
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin)
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = (await request.json().catch(() => ({}))) ?? {};
    const { year, id, approved } = body.milestone ?? {};
    if (typeof approved !== "boolean")
      return NextResponse.json(
        { error: "milestone.approved must be a boolean." },
        { status: 400 },
      );

    // Everything the approval means — the member key, the year and id bounds,
    // the milestone map, the XP reprice — is decided in one place: Postgres.
    // A value that is not a number reaches the RPC as null and is refused there.
    const yearNum = Number(year);
    const out = await supabaseRpc<Record<string, unknown>>("portal_admin_approve", {
      p_user_id: String(body.userId ?? ""),
      p_year: Number.isInteger(yearNum) ? yearNum : null,
      p_id: String(id ?? ""),
      p_approved: approved,
    }, admin.id);

    const milestoneId = String(id ?? "").trim();
    if (approved && milestoneId) {
      const db = await getDb();
      await createNotification(db, String(body.userId ?? "").trim(), {
        type: "portal_milestone",
        title: "Milestone approved",
        body: `Your instructor approved ${milestoneId} (Year ${yearNum}).`,
        data: { year: yearNum, milestoneId },
      });
    }

    return NextResponse.json({ data: out ?? {} });
  } catch (e) {
    return rpcFailureResponse(e, "Failed to save milestone approval");
  }
}
