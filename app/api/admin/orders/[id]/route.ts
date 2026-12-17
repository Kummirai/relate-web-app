import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";

/**
 * Update an order's fulfilment state.
 *
 *   PATCH /api/admin/orders/[id]
 *   body  { status?: OrderStatus, eta?: "YYYY-MM-DD", note?: string }
 *
 * Every real status change is appended to `statusHistory` inside
 * `store_admin_update_order`, which is what the mobile progress timeline
 * renders. Marking an order `payment_received` is what confirms the money, so
 * the row is locked while it is being moved.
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
    const saved = await supabaseRpc<Record<string, unknown> | null>(
      "store_admin_update_order",
      {
        p_id: id,
        // Omitted fields stay null so the RPC can tell "unchanged" from "cleared".
        p_status: body.status === undefined ? null : String(body.status),
        p_eta: body.eta === undefined ? null : String(body.eta),
        p_note: body.note === undefined ? null : String(body.note),
      },
      admin.id,
    );

    if (!saved) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }
    return NextResponse.json({ data: saved });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to update order");
  }
}
