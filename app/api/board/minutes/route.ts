import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import {
  composeMinutesSummary,
  formatBoardDate,
  listBoardMembers,
  notifyBoardMember,
  notifyBoardMembers,
  pickText,
  sanitizeActionItems,
  sanitizeMinutesSections,
  serializeMinutes,
  serializeMinutesSummary,
} from "@/lib/board-governance";

/**
 * Published minutes archive. Search covers the summary, decisions and every
 * action item; `filter` narrows by task state and the 48-hour rule.
 * `view=cards` returns only the list-card fields so the mobile archive can
 * show a whole year of sittings without loading every decision.
 *
 * What a sitting is, whether it has been minuted, and how late the record was
 * logged are Postgres' business (`board_minutes_list` / `board_minutes_publish`);
 * the roster the items are assigned from and the notices are not.
 *
 * GET /api/board/minutes?search=&filter=all|pending|on-time|late&view=cards
 */
export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const rows = await supabaseRpc<any[]>(
      "board_minutes_list",
      {
        p_meeting_id: searchParams.get("meetingId"),
        p_filter: searchParams.get("filter") || "all",
        // Two characters or more, or the archive matches every resolution.
        p_search: (searchParams.get("search") || "").trim(),
        p_limit: 200,
      },
      admin.id,
    );
    const records = Array.isArray(rows) ? rows : [];
    const cardsOnly = searchParams.get("view") === "cards";

    if (cardsOnly) {
      return NextResponse.json({
        data: records.map(serializeMinutesSummary),
        currentUserId: admin.id,
      });
    }

    const db = await getDb();
    return NextResponse.json({
      data: records.map((row) => serializeMinutes(row, admin.id)),
      boardMembers: await listBoardMembers(db),
      currentUserId: admin.id,
    });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to load minutes");
  }
}

/**
 * Secretary publishes minutes for a past meeting: attendance register, the
 * decision summary, the signed document URL and the action items raised.
 *
 * POST /api/board/minutes
 */
export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const sections = sanitizeMinutesSections(body?.sections);
    const summary = sections.length
      ? composeMinutesSummary(sections)
      : pickText(body?.summary, 20000);

    const db = await getDb();
    const members = await listBoardMembers(db);
    const actionItems = sanitizeActionItems(body?.actionItems, members);

    const published = await supabaseRpc<any>(
      "board_minutes_publish",
      {
        p_meeting_id: pickText(body?.meetingId, 64),
        p_summary: summary,
        p_sections: sections,
        p_document_url: pickText(body?.minutesDocumentUrl, 600),
        p_action_items: actionItems,
        // The confirmed attendance goes up as the secretary marked it; merging it
        // into the register, and refusing anyone the sitting never invited, is the
        // RPC's decision.
        p_rsvps: Array.isArray(body?.attendance) ? body.attendance : null,
      },
      admin.id,
    );

    const minutes = serializeMinutes(published, admin.id);
    const when = formatBoardDate(minutes.meetingDate);
    const taskSummary = minutes.actionItems.length
      ? `${minutes.actionItems.length} action item${minutes.actionItems.length === 1 ? "" : "s"} assigned.`
      : "No action items were raised.";
    await notifyBoardMembers(
      db,
      members,
      {
        type: "board_minutes_published",
        title: "Board minutes published",
        body: `${minutes.meetingTitle} — ${when}. ${taskSummary}`,
        data: { minutesId: minutes._id, meetingId: minutes.meetingId },
        email: {
          subject: `Board minutes published: ${minutes.meetingTitle}`,
          paragraphs: [
            `Minutes from ${minutes.meetingTitle} have been published.`,
            `Meeting: ${when}`,
            `Published by: ${minutes.publishedByName}`,
            minutes.within48h
              ? "Logged within the 48-hour governance window."
              : `Logged ${minutes.hoursAfterMeeting} hours after the meeting — outside the 48-hour window.`,
            ...(minutes.actionItems.length
              ? [
                  "Action items:",
                  ...minutes.actionItems.map(
                    (item) =>
                      `• ${item.taskDescription} — ${item.assigneeName}${item.dueDate ? ` (due ${formatBoardDate(item.dueDate)})` : ""}`,
                  ),
                ]
              : []),
          ],
        },
      },
      admin.id,
    );

    // Each assignee also gets a direct nudge about their own tasks.
    const perAssignee = new Map<string, number>();
    for (const item of minutes.actionItems) {
      perAssignee.set(item.assigneeId, (perAssignee.get(item.assigneeId) || 0) + 1);
    }
    for (const member of members) {
      const count = perAssignee.get(member.id);
      if (!count || member.id === admin.id) continue;
      await notifyBoardMember(db, member, {
        type: "board_action_assigned",
        title: "Board action assigned",
        body: `${count} action item${count === 1 ? "" : "s"} from ${minutes.meetingTitle}.`,
        data: { minutesId: minutes._id, meetingId: minutes.meetingId },
      });
    }

    return NextResponse.json({ data: minutes }, { status: 201 });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to publish the minutes");
  }
}
