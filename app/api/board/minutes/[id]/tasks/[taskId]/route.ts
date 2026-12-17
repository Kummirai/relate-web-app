import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import { notifyBoardMember, serializeMinutes } from "@/lib/board-governance";

/**
 * Assignee (or an admin) moves an action item through
 * PENDING -> IN_PROGRESS -> DONE.
 *
 * Which of those two a caller is — assignee, board, or neither — is decided
 * against the row in Postgres, which answers with the item, the record beside it
 * for the counts, and whether the caller was acting as an admin.
 *
 * PATCH /api/board/minutes/[id]/tasks/[taskId]  { status }
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; taskId: string }> },
) {
  try {
    const session = await resolveSession(request);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id, taskId } = await params;
    const body = await request.json().catch(() => ({}));

    const result = await supabaseRpc<any>(
      "board_task_update",
      {
        p_minutes_id: id,
        p_task_id: taskId,
        p_status: String(body?.status ?? ""),
      },
      session.id,
    );

    const minutes = serializeMinutes(result?.minutes, session.id);
    // Keep the secretary in the loop when an assignee finishes their item.
    if (!result?.isAdmin && minutes.publishedBy && body?.status === "DONE") {
      const db = await getDb();
      await notifyBoardMember(
        db,
        {
          id: minutes.publishedBy,
          name: minutes.publishedByName || "Board Secretary",
          email: "",
          role: "admin",
        },
        {
          type: "board_action_completed",
          title: "Board action completed",
          body: `${result.task?.assigneeName || "A board member"} completed: ${result.task?.taskDescription}`,
          data: {
            minutesId: minutes._id,
            meetingId: minutes.meetingId,
            taskId,
          },
        },
      );
    }

    return NextResponse.json({
      data: { task: result?.task ?? null, counts: minutes.counts },
    });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to update the action item");
  }
}
