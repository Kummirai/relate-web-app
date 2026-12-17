import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";

/**
 * Admin merch management.
 *
 *   GET    /api/admin/store   Every item, including the unpublished ones.
 *   POST   /api/admin/store   Create an item.
 *
 * The console is authenticated here, so the admin's id travels to Postgres as
 * `p_actor` and `store_admin_items` / `store_admin_save_item` re-check that the
 * account really holds role='admin' before they read or write anything.
 */
export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const category = searchParams.get("category") ?? "";
    const rows = await supabaseRpc<unknown[]>(
      "store_admin_items",
      {
        p_category: category === "all" ? "" : category,
        p_limit: 300,
      },
      admin.id,
    );

    return NextResponse.json({ data: Array.isArray(rows) ? rows : [] });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to load merch");
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const data = await request.json().catch(() => ({}));
    const saved = await supabaseRpc<Record<string, unknown>>(
      "store_admin_save_item",
      { p_id: String(data?.id ?? ""), p_item: data },
      admin.id,
    );

    if (!saved) {
      return NextResponse.json({ error: "Failed to create merch" }, { status: 400 });
    }
    return NextResponse.json(saved, { status: 201 });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to create merch");
  }
}
