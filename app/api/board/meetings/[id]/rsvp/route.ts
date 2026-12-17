import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import { pickText, serializeMeeting } from "@/lib/board-governance";

/**
 * Board member: record attendance for the signed-in admin. An apology can
 * carry a short reason so the chair and secretary know why a member is away.
 *
 * `board_meeting_rsvp` owns the register: which answers are allowed, that a
 * member only ever writes their own row, that a reason left out of the request
 * survives, and that a member promoted after the invitation is appended rather
 * than refused. An empty string is sent only when the member meant to clear it.
 *
 * PATCH /api/board/meetings/[id]/rsvp
 *   { status: "ATTENDING" | "APOLOGY", reason?: string }
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const reason =
      typeof body?.reason === "string" ? pickText(body.reason, 300) : null;

    const updated = await supabaseRpc<any>(
      "board_meeting_rsvp",
      { p_id: id, p_status: String(body?.status ?? ""), p_reason: reason },
      admin.id,
    );

    return NextResponse.json({ data: serializeMeeting(updated) });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to save your RSVP");
  }
}
