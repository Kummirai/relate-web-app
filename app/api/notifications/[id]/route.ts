import { NextRequest, NextResponse } from "next/server";
import { resolveSession } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";

/**
 * POST /api/notifications/[id]
 *   → marks ONE notification as read (opening a single item must never
 *     clear the rest). Returns the caller's remaining unread count.
 *
 * The ids are `ntf_...` strings from Postgres, so the ObjectId check this
 * carried while the rows lived in Mongo would reject every real call. The RPC
 * only touches rows belonging to the actor, so an id from someone else's inbox
 * clears nothing.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const user = await resolveSession(request);
    if (!user || !id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const unread = await supabaseRpc<number>("notifications_mark_read", {
      p_id: id,
    }, user.id);
    return NextResponse.json({ success: true, unread });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to update notification");
  }
}
