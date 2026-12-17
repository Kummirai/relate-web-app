import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";

/**
 * Admin-only register of the equipment Relate World owns.
 *
 * The nine categories, the year bounds, the text truncation and the admin gate
 * all live in Supabase (`asset_list` / `asset_save` / `asset_delete`) so the web
 * page and the phone cannot drift apart on what a valid row is.
 */

/** GET /api/assets */
export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const data = await supabaseRpc<unknown[]>("asset_list", { p_limit: 500 }, admin.id);
    return NextResponse.json({ data: Array.isArray(data) ? data : [] });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to load assets");
  }
}

/**
 * The optional acquisition year, shaped the way the old normaliser did: blank or
 * unusable values reach Postgres as null instead of as a cast error. The range
 * itself is the RPC's decision.
 */
function yearParam(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function assetFields(body: any) {
  return {
    p_name: typeof body?.name === "string" ? body.name : String(body?.name ?? ""),
    p_category: typeof body?.category === "string" ? body.category : null,
    p_description: typeof body?.description === "string" ? body.description : null,
    p_year: yearParam(body?.year),
    p_model: typeof body?.model === "string" ? body.model : null,
    p_serial_number: typeof body?.serialNumber === "string" ? body.serialNumber : null,
  };
}

/** POST /api/assets */
export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const data = await supabaseRpc<Record<string, unknown>>("asset_save", {
      ...assetFields(body),
    }, admin.id);

    return NextResponse.json({ data }, { status: 201 });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to create asset");
  }
}

/** PUT /api/assets — a full replacement of the row, as it was under Mongo. */
export async function PUT(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id, ...body } = await request.json();
    const data = await supabaseRpc<Record<string, unknown>>("asset_save", {
      p_id: String(id ?? ""),
      ...assetFields(body),
    }, admin.id);

    return NextResponse.json({ data });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to update asset");
  }
}

/** DELETE /api/assets */
export async function DELETE(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await request.json().catch(() => ({}));
    await supabaseRpc("asset_delete", { p_id: String(id ?? "") }, admin.id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to delete asset");
  }
}