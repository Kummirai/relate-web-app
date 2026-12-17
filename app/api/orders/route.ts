import { NextRequest, NextResponse } from "next/server";
import { resolveSession } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import { publicOptions } from "@/lib/public-api/render";

/**
 * Checkout and order history.
 *
 *   POST /api/orders   Place an order (signed-in buyers only).
 *   GET  /api/orders   The signed-in buyer's orders, newest first.
 *
 * The receipt carries the order number and the banking details so the buyer can
 * pay by EFT immediately — payment is confirmed by an admin, which moves the
 * order to `payment_received`.
 *
 * Prices, the total and the receipt number are all worked out inside
 * `store_order_place`, so nothing the browser sends decides what is charged.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await resolveSession(request);
    if (!user) {
      return NextResponse.json(
        { error: "Sign in to place an order" },
        { status: 401 },
      );
    }

    // The body must be read before any auth helper touches the stream again.
    const body = await request.json().catch(() => ({}));
    const receipt = await supabaseRpc<{ order: unknown; banking: unknown }>(
      "store_order_place",
      {
        p_items: Array.isArray(body.items) ? body.items : [],
        p_customer: body.customer && typeof body.customer === "object" ? body.customer : {},
      },
      user.id,
    );

    return NextResponse.json({ data: receipt }, { status: 201 });
  } catch (err) {
    return rpcFailureResponse(err, "Couldn't place the order");
  }
}

export async function GET(request: NextRequest) {
  try {
    const user = await resolveSession(request);
    if (!user) {
      return NextResponse.json(
        { error: "Sign in to see your orders" },
        { status: 401 },
      );
    }

    const rows = await supabaseRpc<unknown[]>("store_orders_mine", {}, user.id);
    return NextResponse.json({ data: Array.isArray(rows) ? rows : [] });
  } catch {
    return NextResponse.json(
      { error: "Failed to load orders" },
      { status: 500 },
    );
  }
}

export { publicOptions as OPTIONS };
