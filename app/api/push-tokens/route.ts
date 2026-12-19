import { NextRequest, NextResponse } from "next/server";
import { resolveSession } from "@/lib/community-auth";
import { withCpuTiming } from "@/lib/api-timing";
import { supabaseRpc } from "@/lib/supabase-rpc";

/**
 * Registers a push credential for the signed-in member in Supabase
 * `push_tokens`, the table the senders read. The shipped PWA bundle still calls
 * this route, so it stays open even though a current app build writes the row
 * itself; the handover rule — a device belongs to one account at a time — lives
 * in the RPC so both paths enforce it.
 */
async function handlePost(request: NextRequest) {
  try {
    const user = await resolveSession(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const data = await request.json();
    const token = typeof data.token === "string" ? data.token.trim() : "";
    if (!token || token.length > 2048) {
      return NextResponse.json({ error: "Push token is required" }, { status: 400 });
    }
    const deviceId = typeof data.deviceId === "string" ? data.deviceId.trim().slice(0, 64) : "";

    const ok = await supabaseRpc<boolean>(
      "push_token_register",
      {
        p_token: token,
        p_platform: typeof data.platform === "string" ? data.platform : "unknown",
        p_device_id: deviceId || null,
      },
      user.id,
    );
    if (!ok) return NextResponse.json({ error: "Failed to register push token" }, { status: 400 });
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Failed to register push token" }, { status: 500 });
  }
}

export const POST = withCpuTiming("push-tokens.POST", handlePost);
