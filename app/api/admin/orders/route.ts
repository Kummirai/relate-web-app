import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";

/**
 * Order queue for the admin web app.
 *
 *   GET /api/admin/orders                  All orders, newest first.
 *   GET /api/admin/orders?status=received  Filter by fulfilment status.
 *
 * Receipts now live in Supabase, so the queue the console sees and the history
 * a buyer sees in the app are the same rows.
 */
export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status") ?? "";
    const rows = await supabaseRpc<unknown[]>(
      "store_admin_orders",
      { p_status: status, p_limit: 300 },
      admin.id,
    );

    return NextResponse.json({ data: Array.isArray(rows) ? rows : [] });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to load orders");
  }
}
