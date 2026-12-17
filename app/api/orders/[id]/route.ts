import { NextRequest, NextResponse } from "next/server";
import { resolveSession } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";

/**
 * A single order — receipt, banking details and progress timeline.
 *
 *   GET /api/orders/[id]   The buyer who placed it, or an admin.
 *
 * The id is either the row id or the human-facing order number
 * (`RW-2026-0001`), so a receipt link works either way. `store_order_get`
 * applies the owner-or-admin rule itself, so a receipt that exists but is not
 * yours reads the same as one that does not.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const user = await resolveSession(request);
    const found = await supabaseRpc<{ order: unknown; banking: unknown } | null>(
      "store_order_get",
      { p_id: id },
      user?.id,
    );

    if (!found?.order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    return NextResponse.json({ data: found.order, banking: found.banking ?? null });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to load order");
  }
}
