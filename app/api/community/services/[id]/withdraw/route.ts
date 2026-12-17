import { NextRequest, NextResponse } from "next/server";
import { resolveSession } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";

/**
 * Release a claimed service (before or after submitting) so it returns to
 * the open list for someone else.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const user = await resolveSession(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const data = await supabaseRpc<Record<string, unknown>>(
      "service_withdraw",
      { p_id: id },
      user.id,
    );
    return NextResponse.json({ data });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to withdraw");
  }
}
