import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { resolveSession, requireAdmin } from "@/lib/community-auth";
import { parseDueDate } from "@/lib/club-services";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import { createNotification } from "@/lib/inapp-notify";
import { getUserPushTokens, sendPushNotifications } from "@/lib/push";

const SUPABASE_URL =
  process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

async function payApprovedWorker(
  workerId: string,
  amount: number,
  serviceTitle: string,
  serviceId: string,
  db: any,
  knownEmail?: string,
): Promise<string> {
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    throw new Error("Smart Saver settlement is not configured");
  }
  const email =
    knownEmail ||
    (await db.collection("user").findOne({
      $or: [{ id: workerId }, { _id: ObjectId.isValid(workerId) ? new ObjectId(workerId) : null }],
    }))?.email;
  if (!email) throw new Error("The worker account has no email address");

  const authResponse = await fetch(
    `${SUPABASE_URL}/auth/v1/admin/users?email=${encodeURIComponent(email)}`,
    {
      headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}` },
      cache: "no-store",
    },
  );
  if (!authResponse.ok) throw new Error("Could not find the worker in Smart Saver");
  const authResult = await authResponse.json();
  const authUser = (authResult.users ?? []).find(
    (user: any) => user.email?.toLowerCase() === String(email).toLowerCase(),
  );
  if (!authUser?.id) throw new Error("The worker has no linked Smart Saver account");

  const accountsUrl = new URL(`${SUPABASE_URL}/rest/v1/accounts`);
  accountsUrl.searchParams.set("select", "id");
  accountsUrl.searchParams.set("user_id", `eq.${authUser.id}`);
  accountsUrl.searchParams.set("account_type", "eq.relate");
  accountsUrl.searchParams.set("limit", "1");
  const accountsResponse = await fetch(accountsUrl, {
    headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}` },
    cache: "no-store",
  });
  if (!accountsResponse.ok) throw new Error("Could not load the Smart Saver account");
  const accounts = await accountsResponse.json();
  const accountId = accounts?.[0]?.id;
  if (!accountId) throw new Error("The worker has no Relate account in Smart Saver");

  const settlementResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/rpc/relate_settle_account`,
    {
      method: "POST",
      headers: {
        apikey: SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_destination_account_id: accountId,
        p_amount: amount,
        p_description: `Service payment: ${serviceTitle} (${serviceId})`,
      }),
      cache: "no-store",
    },
  );
  if (!settlementResponse.ok) throw new Error("Smart Saver could not process the payment");
  return accountId;
}

/**
 * One service.
 *
 *  - GET: detail for signed-in members.
 *  - PATCH: admin only. Either edits fields, or runs a review action:
 *      approve — submitted work is accepted (notifies the claimer)
 *      reopen  — release the claim back to open (notifies the claimer)
 *      close   — retire the service (notifies the claimer if there is one)
 *
 * Approval is two-phase because the Smart Saver settlement is an HTTP call that
 * cannot share a transaction with the row: Postgres says what may be paid
 * (`service_payout_check`), the money moves, then the result is recorded with
 * `service_edit(action => 'approve')`. A settlement that fails leaves the listing
 * submitted and waiting, and the paid marker stops it being paid twice.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const user = await resolveSession(request);
    const data = await supabaseRpc<Record<string, unknown>>(
      "service_get",
      { p_id: id },
      user?.id || null,
    );
    return NextResponse.json({ data });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to load service");
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const action = typeof body.action === "string" ? body.action : null;
    const note = typeof body.note === "string" ? body.note : null;

    // The row as it stands: the notification copy is written from the state the
    // listing had *before* this edit, and who held the claim at that point.
    const existing = await supabaseRpc<Record<string, any>>(
      "service_get",
      { p_id: id },
      admin.id,
    );

    let notifyClaimer: { title: string; body: string } | null = null;
    let updated: Record<string, unknown>;

    if (action === "approve") {
      const payout = await supabaseRpc<Record<string, any>>(
        "service_payout_check",
        { p_id: id },
        admin.id,
      );
      const rewardAmount = Number(payout.rewardAmount);
      const db = await getDb();
      let paymentAccountId: string;
      try {
        paymentAccountId = await payApprovedWorker(
          String(payout.workerId ?? ""),
          rewardAmount,
          String(payout.title ?? ""),
          id,
          db,
          String(payout.workerEmail ?? ""),
        );
      } catch (error) {
        return NextResponse.json(
          { error: error instanceof Error ? error.message : "Payment could not be made" },
          { status: 502 },
        );
      }
      updated = await supabaseRpc<Record<string, unknown>>(
        "service_edit",
        {
          p_id: id,
          p_action: "approve",
          p_note: note,
          p_payment_account_id: paymentAccountId,
          p_payment_amount: rewardAmount,
        },
        admin.id,
      );
      if (existing.acceptedById) {
        notifyClaimer = {
          title: "Service approved",
          body: `${rewardAmount} was paid to your Smart Saver Relate account. Open Smart Saver to see your new balance.`,
        };
      }
    } else {
      // Reopen, close and plain field edits all run through one RPC so the state
      // rules cannot drift from the ones the phone relies on.
      updated = await supabaseRpc<Record<string, unknown>>(
        "service_edit",
        {
          p_id: id,
          p_title: typeof body.title === "string" ? body.title : null,
          p_description: typeof body.description === "string" ? body.description : null,
          p_type: typeof body.type === "string" ? body.type : null,
          p_due_date:
            body.dueDate === undefined ? null : parseDueDate(body.dueDate)?.toISOString() ?? null,
          p_has_due_date: body.dueDate !== undefined,
          p_club_slug: typeof body.clubSlug === "string" ? body.clubSlug : null,
          p_has_club_slug: body.clubSlug !== undefined,
          p_action: action,
          p_note: note,
        },
        admin.id,
      );

      if (action === "reopen" && existing.acceptedById && existing.status !== "open") {
        notifyClaimer = {
          title: "Service updated",
          body: `"${existing.title}" was reopened — check what's needed.`,
        };
      } else if (action === "close" && existing.acceptedById && existing.status !== "closed") {
        notifyClaimer = {
          title: "Service closed",
          body: `"${existing.title}" is no longer taking work.`,
        };
      }
    }

    if (notifyClaimer && existing.acceptedById && existing.acceptedById !== admin.id) {
      const db = await getDb();
      const data = { section: "services", itemId: id };
      await Promise.all([
        createNotification(db, existing.acceptedById, {
          type: "service_status",
          title: notifyClaimer.title,
          body: notifyClaimer.body,
          data,
        }),
        sendPushNotifications(
          await getUserPushTokens(db, existing.acceptedById),
          notifyClaimer.title,
          notifyClaimer.body,
          data,
        ),
      ]);
    }

    return NextResponse.json({ data: updated });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to update service");
  }
}
