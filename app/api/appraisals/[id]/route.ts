import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { requireAdmin, resolveSession } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import { createNotification, notifyAdmins } from "@/lib/inapp-notify";
import {
  getAdminPushTokens,
  getUserPushTokens,
  sendPushNotifications,
} from "@/lib/push";
import {
  APPRAISAL_FORMS,
  isAppraisalType,
  sanitizeAnswers,
  scoreAppraisal,
  STATUS_LABELS,
  type AppraisalStatus,
} from "@/lib/appraisals";

/**
 * One appraisal: read it, file it, or sign it off.
 *
 * The row lives in Supabase and the state machine — who may file it, and that a
 * review only happens on a submitted form — is the RPC's. What stays here is the
 * scorer, because both consoles need the section breakdown while the member is
 * still typing, and the `form` the screens render.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const session = await resolveSession(request);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const admin = await requireAdmin(request);
    const doc = await supabaseRpc<Record<string, any>>("appraisal_get", { p_id: id }, session.id);

    const type = isAppraisalType(doc.type) ? doc.type : "individual";
    const answers = doc.answers && typeof doc.answers === "object" ? doc.answers : {};
    const scored = scoreAppraisal(type, answers);
    const result =
      doc.status === "assigned" || doc.status === "rejected"
        ? scored
        : {
            score: typeof doc.score === "number" ? doc.score : null,
            band: doc.band || null,
            sections: scored.sections,
          };

    return NextResponse.json({
      data: {
        ...doc,
        type,
        title: APPRAISAL_FORMS[type].title,
        subjectName: doc.subjectName || "Member",
        statusLabel: STATUS_LABELS[doc.status as AppraisalStatus] ?? doc.status,
        answers,
        score: result.score,
        band: result.band,
        sections: result.sections,
        form: APPRAISAL_FORMS[type],
        reviewNotes: doc.reviewNotes || "",
        submittedAt: doc.submittedAt || null,
        reviewedAt: doc.reviewedAt || null,
        createdAt: doc.createdAt || null,
        canSubmit:
          !admin &&
          !!session &&
          doc.subjectUserId === session.id &&
          (doc.status === "assigned" || doc.status === "rejected"),
        canReview: !!admin && doc.status === "submitted",
      },
    });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to load appraisal");
  }
}

/**
 * Members submit their answers (again, after a rejection). Admins approve or send
 * the form back with notes; approving is what publishes the score to the
 * organisation performance screen.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const session = await resolveSession(request);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const admin = await requireAdmin(request);
    const body = await request.json().catch(() => ({}));
    const action = typeof body?.action === "string" ? body.action : "";
    const db = await getDb();

    if (action === "approve" || action === "reject") {
      if (!admin) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      const notes =
        typeof body?.notes === "string" ? body.notes.trim().slice(0, 2000) : "";
      const reviewed = await supabaseRpc<Record<string, any>>(
        "appraisal_review",
        { p_id: id, p_action: action, p_notes: notes },
        admin.id,
      );
      const approved = reviewed.status === "approved";
      const title = approved ? "Appraisal approved" : "Appraisal sent back";
      const message = approved
        ? `Your ${reviewed.season} ${reviewed.seasonYear} appraisal was approved — ${reviewed.score}%.`
        : `Your ${reviewed.season} ${reviewed.seasonYear} appraisal was sent back with notes.`;
      await Promise.all([
        createNotification(db, String(reviewed.subjectUserId ?? ""), {
          type: approved ? "appraisal_approved" : "appraisal_rejected",
          title,
          body: message,
          data: { appraisalId: id },
        }),
        sendPushNotifications(
          await getUserPushTokens(db, String(reviewed.subjectUserId ?? "")),
          title,
          message,
          {
            type: approved ? "appraisal_approved" : "appraisal_rejected",
            appraisalId: id,
          },
        ),
      ]);

      return NextResponse.json({
        data: { status: reviewed.status, score: reviewed.score ?? null },
      });
    }

    // Filing the form belongs to the member it was allocated to: the RPC refuses
    // anyone else, an admin included, because the answers are their own statement.
    const doc = await supabaseRpc<Record<string, any>>("appraisal_get", { p_id: id }, session.id);
    const type = isAppraisalType(doc.type) ? doc.type : "individual";
    const answers = sanitizeAnswers(type, body?.answers);
    const { score, band } = scoreAppraisal(type, answers);
    const row = await supabaseRpc<Record<string, any>>(
      "appraisal_submit",
      { p_id: id, p_answers: answers, p_score: score, p_band: band },
      session.id,
    );

    const title =
      type === "department"
        ? `Department appraisal submitted — ${row.department || row.subjectName}`
        : `Appraisal submitted — ${row.subjectName}`;
    const message = `${row.season} ${row.seasonYear} appraisal is ready for review.`;
    const adminTokens = await getAdminPushTokens(db, session.id);
    await Promise.all([
      notifyAdmins(
        db,
        {
          type: "appraisal_submitted",
          title,
          body: message,
          data: { appraisalId: id },
        },
        session.id,
      ),
      sendPushNotifications(adminTokens, title, message, {
        type: "appraisal_submitted",
        appraisalId: id,
      }),
    ]);

    return NextResponse.json({ data: { status: row.status, score, band } });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to update appraisal");
  }
}
