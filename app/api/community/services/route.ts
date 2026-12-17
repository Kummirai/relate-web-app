import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession, requireAdmin } from "@/lib/community-auth";
import { parseDueDate } from "@/lib/club-services";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import { notifyAllUsers } from "@/lib/inapp-notify";
import { getAllPushTokens, sendPushNotifications } from "@/lib/push";

/**
 * Club services (the member services marketplace).
 *
 *  - GET: the board. `?status=` filters, `?mine=1` returns only the services the
 *    caller has claimed. Rows carry `isClaimedByMe`.
 *  - POST: admin-only. Posts a new service and notifies every member
 *    (in-app + push) so they can claim it.
 *
 * The rows live in Supabase (`club_service`); the nine labels, the state machine and
 * the admin gate are the RPCs' decision, so the phone and this console cannot drift
 * apart on what a valid listing is. Notifications still go through Mongo.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await resolveSession(request);
    const params = request.nextUrl.searchParams;

    const data = await supabaseRpc<unknown[]>("service_list", {
      p_status: params.get("status"),
      p_mine: params.get("mine") === "1",
      p_limit: 100,
    }, user?.id || null);

    return NextResponse.json({ data: Array.isArray(data) ? data : [] });
  } catch (err) {
    // The board failing to load shows an empty one, as it did when Mongo was down.
    console.error("[services] list failed", err);
    return NextResponse.json({ data: [] });
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const dueDate = parseDueDate(body.dueDate);
    const rewardAmount = Number(body.rewardAmount);

    const service = await supabaseRpc<Record<string, any>>("service_post", {
      p_title: title,
      p_description: typeof body.description === "string" ? body.description : "",
      p_type: typeof body.type === "string" ? body.type : null,
      p_club_slug: typeof body.clubSlug === "string" ? body.clubSlug : null,
      p_reward_amount: Number.isFinite(rewardAmount) ? rewardAmount : null,
      p_due_date: dueDate ? dueDate.toISOString() : null,
    }, admin.id);

    const db = await getDb();
    const itemId = String(service?._id ?? "");
    const posterName = service?.posterName || admin.name || "Admin";
    const titleText = "New service posted";
    const bodyText = `${posterName} posted a service — ${service?.title ?? title}`;
    const data = { section: "services", itemId };
    await Promise.all([
      notifyAllUsers(
        db,
        { type: "service_posted", title: titleText, body: bodyText, data },
        admin.id,
      ),
      sendPushNotifications(await getAllPushTokens(db, admin.id), titleText, bodyText, data),
    ]);

    return NextResponse.json({ data: service }, { status: 201 });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to post service");
  }
}
