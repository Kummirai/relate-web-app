import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import {
  agendaEmailLines,
  formatBoardDate,
  listBoardMembers,
  notifyBoardMembers,
  parseMeetingLink,
  pickText,
  sanitizeAgenda,
  serializeMeeting,
} from "@/lib/board-governance";

/**
 * Admin (board member): one meeting as a read-only record — the schedule
 * screen is for creating and editing, so viewing a sitting never starts
 * from the scheduler form.
 *
 * The sitting, its id rules and the "not found" answer all come from
 * `board_meeting_get`; this route only decides what to tell the board about
 * afterwards.
 *
 * GET /api/board/meetings/[id]
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const meeting = await supabaseRpc<any>(
      "board_meeting_get",
      { p_id: id },
      admin.id,
    );

    return NextResponse.json({
      data: serializeMeeting(meeting),
      currentUserId: admin.id,
    });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to load the meeting");
  }
}

/**
 * Admin (secretary): update a meeting. Every board member is told about the
 * change by in-app, push and email.
 *
 * Only the fields the secretary touched are sent, because the RPC keeps
 * "not sent" distinguishable from "cleared" — which is how an untouched
 * agenda survives a title change.
 *
 * PATCH /api/board/meetings/[id]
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
    const patch: Record<string, unknown> = {};

    if (typeof body?.title === "string") patch.title = pickText(body.title, 160);
    if (body?.scheduledDate !== undefined) patch.scheduledDate = body.scheduledDate;
    if (typeof body?.location === "string") {
      patch.location = pickText(body.location, 160);
    }
    if (body?.meetingLink !== undefined) {
      const meetingLink = parseMeetingLink(body.meetingLink);
      if (meetingLink === null) {
        return NextResponse.json(
          { error: "Enter a full meeting link starting with https://" },
          { status: 400 },
        );
      }
      patch.meetingLink = meetingLink;
    }
    if (body?.agenda !== undefined) patch.agenda = sanitizeAgenda(body.agenda);
    if (body?.status !== undefined) patch.status = body.status;

    if (!Object.keys(patch).length) {
      return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
    }

    const updated = await supabaseRpc<any>(
      "board_meeting_update",
      { p_id: id, p_patch: patch },
      admin.id,
    );

    const meeting = serializeMeeting(updated);
    const db = await getDb();
    const when = formatBoardDate(meeting.scheduledDate);
    await notifyBoardMembers(
      db,
      await listBoardMembers(db),
      {
        type: "board_meeting_updated",
        title: "Board meeting updated",
        body: `${meeting.title} — ${when}.`,
        data: { meetingId: meeting._id },
        email: {
          subject: `Board meeting updated: ${meeting.title}`,
          paragraphs: [
            "A board meeting has been updated.",
            `When: ${when}`,
            `Where: ${meeting.location}`,
            ...(meeting.meetingLink ? [`Join online: ${meeting.meetingLink}`] : []),
            ...(meeting.agenda.length
              ? ["Agenda:", ...agendaEmailLines(meeting.agenda)]
              : []),
            "Open the board governance portal to confirm your attendance or send apologies.",
          ],
        },
      },
      admin.id,
    );

    return NextResponse.json({ data: meeting });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to update the meeting");
  }
}

/**
 * Admin (secretary): remove a meeting scheduled in error. Meetings that
 * already have minutes must have those withdrawn first, so no published
 * record is orphaned — `board_meeting_delete` makes that refusal and hands
 * back the sitting it removed so the board can be told what is gone.
 *
 * DELETE /api/board/meetings/[id]
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const removed = serializeMeeting(
      await supabaseRpc<any>("board_meeting_delete", { p_id: id }, admin.id),
    );

    const db = await getDb();
    const members = await listBoardMembers(db);
    await notifyBoardMembers(
      db,
      members,
      {
        type: "board_meeting_deleted",
        title: "Board meeting cancelled",
        body: `${removed.title} — ${formatBoardDate(removed.scheduledDate)} was removed from the schedule.`,
        email: {
          subject: `Board meeting removed: ${removed.title}`,
          paragraphs: [
            `${removed.title} has been removed from the board schedule.`,
            `It was due: ${formatBoardDate(removed.scheduledDate)}`,
            "No further attendance is needed.",
          ],
        },
      },
      admin.id,
    );

    return NextResponse.json({ success: true });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to delete the meeting");
  }
}
