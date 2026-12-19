import { NextRequest, NextResponse } from "next/server";
import { resolveSession } from "@/lib/community-auth";
import { withCpuTiming } from "@/lib/api-timing";
import { supabaseRpc } from "@/lib/supabase-rpc";

/**
 * Web push subscriptions are `push_tokens` rows too: the endpoint is the token
 * and the p256dh/auth pair rides along in `subscription`, because a sender
 * cannot encrypt a payload from the endpoint alone. Kept as an endpoint for the
 * PWA bundle that already calls it.
 */
function readSubscription(body: any) {
  const subscription = body?.subscription;
  const endpoint = typeof subscription?.endpoint === "string" ? subscription.endpoint.trim() : "";
  const p256dh = typeof subscription?.keys?.p256dh === "string" ? subscription.keys.p256dh.trim() : "";
  const auth = typeof subscription?.keys?.auth === "string" ? subscription.keys.auth.trim() : "";
  if (!/^https?:\/\//i.test(endpoint) || endpoint.length > 2048 || !p256dh || !auth) return null;
  const deviceId = typeof body?.deviceId === "string" ? body.deviceId.trim().slice(0, 64) : "";
  return { endpoint, deviceId, subscription: { endpoint, keys: { p256dh, auth } } };
}

async function handlePost(request: NextRequest) {
  try {
    const user = await resolveSession(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const parsed = readSubscription(await request.json().catch(() => ({})));
    if (!parsed) {
      return NextResponse.json({ error: "Invalid subscription" }, { status: 400 });
    }

    const ok = await supabaseRpc<boolean>(
      "push_token_register",
      {
        p_token: parsed.endpoint,
        p_platform: "web",
        p_device_id: parsed.deviceId || null,
        p_subscription: parsed.subscription,
      },
      user.id,
    );
    if (!ok) return NextResponse.json({ error: "Failed to register push subscription" }, { status: 400 });
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Failed to register push subscription" }, { status: 500 });
  }
}

async function handleDelete(request: NextRequest) {
  try {
    const user = await resolveSession(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
    if (!endpoint) {
      return NextResponse.json({ error: "Endpoint is required" }, { status: 400 });
    }

    await supabaseRpc("push_token_unregister", { p_token: endpoint }, user.id);
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Failed to remove push subscription" }, { status: 500 });
  }
}

export const POST = withCpuTiming("push-subscriptions.POST", handlePost);
export const DELETE = withCpuTiming("push-subscriptions.DELETE", handleDelete);
