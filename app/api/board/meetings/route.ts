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
  serializeMeetingCard,
} from "@/lib/board-governance";

/**
 * Board meetings — the secretary schedules them here and every board member
 * (admin user) is notified by in-app, push and email.
 *
 * The schedule itself is Supabase's: `board_meeting_list` answers the scope
 * toggle, the status override and the ordering, and `board_meeting_create`
 * decides what a usable title, date and register are. What stays here is the
 * board roster the register is built from and the notices that go out after a
 * sitting is written — neither of which Postgres can see.
 *
 * GET  /api/board/meetings?scope=upcoming|past|all
 * POST /api/board/meetings
 */
export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const scope = searchParams.get("scope") || "upcoming";
    // A status the schedule does not recognise is dropped by the RPC, which is
    // what the Mongo filter did by refusing to add the clause at all.
    const status = searchParams.get("status");

    const rows = await supabaseRpc<any[]>(
      "board_meeting_list",
      { p_scope: scope, p_status: status, p_limit: 200 },
      admin.id,
    );
    const meetings = Array.isArray(rows) ? rows : [];

    // List screens only need the card fields — agenda and RSVPs load on open.
    if (searchParams.get("view") === "cards") {
      return NextResponse.json({
        data: meetings.map(serializeMeetingCard),
        currentUserId: admin.id,
      });
    }

    const db = await getDb();
    return NextResponse.json({
      data: meetings.map(serializeMeeting),
      boardMembers: await listBoardMembers(db),
      currentUserId: admin.id,
    });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to load board meetings");
  }
}

/** Admin (secretary): schedule a meeting for the whole board. */
export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const meetingLink = parseMeetingLink(body?.meetingLink);
    if (meetingLink === null) {
      return NextResponse.json(
        { error: "Enter a full meeting link starting with https://" },
        { status: 400 },
      );
    }

    const db = await getDb();
    // The roster is Mongo's own — every active admin — and the register starts
    // as that list with the scheduler already confirmed. An empty roster means
    // the RPC refuses, exactly as the route did.
    const members = await listBoardMembers(db);
    const agenda = sanitizeAgenda(body?.agenda);

    const created = await supabaseRpc<any>(
      "board_meeting_create",
      {
        p_title: pickText(body?.title, 160),
        p_scheduled_at: String(body?.scheduledDate ?? ""),
        p_location: pickText(body?.location, 160),
        p_meeting_link: meetingLink,
        p_agenda: agenda,
        p_rsvps: members.map((m) => ({
          userId: m.id,
          name: m.name,
          role: m.role,
          status: m.id === admin.id ? "ATTENDING" : "PENDING",
        })),
      },
      admin.id,
    );

    // Everything the board is told about comes off the row that was written, so
    // a default location or a trimmed title reads the same here as on the portal.
    const meeting = serializeMeeting(created);
    const when = formatBoardDate(meeting.scheduledDate);
    await notifyBoardMembers(
      db,
      members,
      {
        type: "board_meeting_scheduled",
        title: "Board meeting scheduled",
        body: `${meeting.title} — ${when}.`,
        data: { meetingId: meeting._id },
        email: {
          subject: `Board meeting scheduled: ${meeting.title}`,
          paragraphs: [
            `A board meeting has been scheduled.`,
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

    return NextResponse.json({ data: meeting }, { status: 201 });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to schedule the meeting");
  }
}
