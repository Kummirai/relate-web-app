import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import {
  composeMinutesSummary,
  formatBoardDate,
  listBoardMembers,
  mergeActionItems,
  notifyBoardMembers,
  pickText,
  rsvpCounts,
  sanitizeMinutesSections,
  serializeMinutes,
  serializeRsvps,
} from "@/lib/board-governance";

/** The record with its sitting's register beside it, as the detail screen reads it. */
function minutesDocument(row: any, viewerId: string) {
  const attendance = row?.attendance
    ? {
        ...row.attendance,
        rsvps: serializeRsvps(row.attendance.rsvps),
        counts: rsvpCounts(serializeRsvps(row.attendance.rsvps)),
      }
    : null;
  return { ...serializeMinutes(row, viewerId), attendance };
}

/**
 * Admin (board member): one full minutes record for the detail screen — the
 * archive lists cards only, so the decisions and action items load on demand.
 *
 * `board_minutes_get` reads the sitting's register in the same pass the Mongo
 * route needed a second query for, and answers null when the sitting is gone so
 * the record still opens.
 *
 * GET /api/board/minutes/[id]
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
    const row = await supabaseRpc<any>("board_minutes_get", { p_id: id }, admin.id);

    return NextResponse.json({ data: minutesDocument(row, admin.id) });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to load the minutes");
  }
}

/**
 * Admin (secretary): correct published minutes. Sections, the signed document
 * and action items can all change; existing tasks keep their id and progress,
 * and the original 48-hour compliance figures are left untouched.
 *
 * The flat summary is written with the sections it was composed from, so the
 * archive's search text cannot fall behind the decisions. Who may write the
 * record at all is the RPC's rule, not a second copy of it here.
 *
 * PATCH /api/board/minutes/[id]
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
    const sending = {
      sections: body?.sections !== undefined,
      summary: typeof body?.summary === "string",
      documentUrl: body?.minutesDocumentUrl !== undefined,
      actionItems: body?.actionItems !== undefined,
      attendance: Array.isArray(body?.attendance),
    };
    if (!Object.values(sending).some(Boolean)) {
      return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
    }

    // Assignees and task ids come from the board roster and the items already on
    // the record, neither of which Postgres can resolve on its own.
    const db = await getDb();
    const [members, current] = await Promise.all([
      listBoardMembers(db),
      supabaseRpc<any>("board_minutes_get", { p_id: id }, admin.id),
    ]);

    const sections = sending.sections
      ? sanitizeMinutesSections(body.sections)
      : null;
    const summary = sections
      ? composeMinutesSummary(sections)
      : sending.summary
        ? pickText(body.summary, 20000)
        : null;

    const updated = await supabaseRpc<any>(
      "board_minutes_update",
      {
        p_id: id,
        p_sections: sections,
        p_summary: summary,
        p_document_url: sending.documentUrl
          ? pickText(body.minutesDocumentUrl, 600)
          : null,
        p_action_items: sending.actionItems
          ? mergeActionItems(body.actionItems, members, current?.actionItems ?? [])
          : null,
        p_rsvps: sending.attendance ? body.attendance : null,
      },
      admin.id,
    );

    return NextResponse.json({ data: serializeMinutes(updated, admin.id) });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to update the minutes");
  }
}

/**
 * Admin (secretary): remove minutes that were logged against the wrong
 * meeting. The meeting goes back to awaiting minutes so it can be re-logged,
 * and the withdrawn record comes back so the board can be told what happened.
 *
 * DELETE /api/board/minutes/[id]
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
    const minutes = serializeMinutes(
      await supabaseRpc<any>("board_minutes_delete", { p_id: id }, admin.id),
      admin.id,
    );

    const db = await getDb();
    const members = await listBoardMembers(db);
    const when = formatBoardDate(minutes.meetingDate);
    await notifyBoardMembers(
      db,
      members,
      {
        type: "board_minutes_deleted",
        title: "Board minutes removed",
        body: `${minutes.meetingTitle} — ${when}. The minutes were withdrawn for correction.`,
        data: { meetingId: minutes.meetingId },
        email: {
          subject: `Board minutes removed: ${minutes.meetingTitle}`,
          paragraphs: [
            `The minutes logged for ${minutes.meetingTitle} have been removed.`,
            `Meeting: ${when}`,
            "They can be logged again once corrected.",
          ],
        },
      },
      admin.id,
    );

    return NextResponse.json({ success: true });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to delete the minutes");
  }
}
