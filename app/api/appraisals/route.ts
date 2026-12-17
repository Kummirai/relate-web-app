import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { findUserById, requireAdmin, resolveSession } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import { createNotification } from "@/lib/inapp-notify";
import { getUserPushTokens, sendPushNotifications } from "@/lib/push";
import {
  currentSeason,
  isAppraisalType,
  SEASONS,
  STATUS_LABELS,
  type AppraisalStatus,
} from "@/lib/appraisals";

/**
 * Appraisal allocation and listing.
 *
 *  - GET: admins see every appraisal, everyone else the ones allocated to them.
 *  - POST: admin only — allocate a form to a member or a department lead.
 *
 * The rows live in Supabase (`appraisals`), and the one-form-per-member rule is the
 * RPC's decision, so the phone and this console cannot issue a duplicate by racing.
 * The season label is resolved here because it follows the server's calendar rather
 * than the database's UTC midnight. Notifications still go through Mongo.
 */
function withLabel(row: any) {
  return {
    ...row,
    statusLabel: STATUS_LABELS[row?.status as AppraisalStatus] ?? row?.status ?? null,
  };
}

export async function GET(request: NextRequest) {
  try {
    const session = await resolveSession(request);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const admin = await requireAdmin(request);
    const status = new URL(request.url).searchParams.get("status");
    // An unrecognised label is ignored rather than searched for, as it was before.
    const wanted = status && STATUS_LABELS[status as AppraisalStatus] ? status : null;

    const rows = await supabaseRpc<unknown[]>("appraisal_list", {
      p_status: wanted,
      p_limit: 200,
    }, session.id);
    const list = Array.isArray(rows) ? rows : [];

    return NextResponse.json({ data: list.map(withLabel), isAdmin: !!admin });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to load appraisals");
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const type = body?.type;
    if (!isAppraisalType(type)) {
      return NextResponse.json(
        { error: "Choose an individual or department appraisal" },
        { status: 400 },
      );
    }

    const userId = typeof body?.userId === "string" ? body.userId.trim() : "";
    if (!userId) {
      return NextResponse.json({ error: "Choose a member" }, { status: 400 });
    }

    const db = await getDb();
    const subject = await findUserById(db, userId);
    if (!subject) {
      return NextResponse.json({ error: "Member not found" }, { status: 404 });
    }

    const department =
      type === "department" && typeof body?.department === "string"
        ? body.department.trim().slice(0, 80)
        : "";
    if (type === "department" && !department) {
      return NextResponse.json(
        { error: "Name the department or club" },
        { status: 400 },
      );
    }

    const season =
      typeof body?.season === "string" &&
      (SEASONS as readonly string[]).includes(body.season)
        ? body.season
        : currentSeason().name;
    const seasonYear =
      Number.isInteger(body?.seasonYear) && body.seasonYear > 2000
        ? body.seasonYear
        : currentSeason().year;

    const created = await supabaseRpc<Record<string, any>>("appraisal_assign", {
      p_type: type,
      p_subject_user_id: userId,
      p_subject_name: subject.name || subject.email || "Member",
      p_department: type === "department" ? department : null,
      p_season: season,
      p_season_year: seasonYear,
    }, admin.id);

    const title =
      type === "department" ? "Department appraisal assigned" : "Appraisal assigned";
    const message =
      type === "department"
        ? `Complete the ${department} appraisal for ${season} ${seasonYear}.`
        : `Complete your ${season} ${seasonYear} appraisal.`;
    const appraisalId = String(created?._id ?? "");
    await Promise.all([
      createNotification(db, userId, {
        type: "appraisal_assigned",
        title,
        body: message,
        data: { appraisalId },
      }),
      sendPushNotifications(
        await getUserPushTokens(db, userId),
        title,
        message,
        { type: "appraisal_assigned", appraisalId },
      ),
    ]);

    return NextResponse.json({ data: withLabel(created) });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to allocate appraisal");
  }
}
