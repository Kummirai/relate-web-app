import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import { publicJson } from "@/lib/public-api/render";

/**
 * Single merch item.
 *
 *   GET    /api/admin/store/[id]        Public — active items only.
 *   PATCH  /api/admin/store/[id]        Admin — partial update.
 *   DELETE /api/admin/store/[id]        Admin — remove.
 *
 * The id is the product slug: `store_item_json` reports it as both `id` and
 * `_id`, so the console keeps using whichever field it already reads.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const item = await supabaseRpc<Record<string, unknown> | null>("store_item_get", { p_id: id });
    if (!item) {
      return publicJson({ error: "Item not found" }, { status: 404, maxAge: 0 });
    }
    return publicJson(item);
  } catch {
    return publicJson({ error: "Failed to load item" }, { status: 500, maxAge: 0 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const data = await request.json().catch(() => ({}));
    const saved = await supabaseRpc<Record<string, unknown> | null>(
      "store_admin_save_item",
      { p_id: id, p_item: data },
      admin.id,
    );
    if (!saved) {
      return NextResponse.json({ error: "Item not found" }, { status: 404 });
    }
    return NextResponse.json(saved);
  } catch (err) {
    return rpcFailureResponse(err, "Failed to update item");
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const removed = await supabaseRpc<boolean>(
      "store_admin_delete_item",
      { p_id: id },
      admin.id,
    );
    if (!removed) {
      return NextResponse.json({ error: "Item not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to delete item");
  }
}
