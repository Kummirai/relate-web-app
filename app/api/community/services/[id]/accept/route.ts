import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import { createNotification } from "@/lib/inapp-notify";
import { getUserPushTokens, sendPushNotifications } from "@/lib/push";

/**
 * Claim an open service. Single-claim: only one member can hold a service
 * at a time, and the swap is atomic so two taps can't both win.
 * Notifies the admin who posted it.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const user = await resolveSession(request);
    if (!user) {
      return NextResponse.json({ error: "Sign in to accept a service" }, { status: 401 });
    }

    // The guard is the claim: `service_claim` only updates a row that is still open.
    const updated = await supabaseRpc<Record<string, any>>(
      "service_claim",
      { p_id: id },
      user.id,
    );

    const db = await getDb();
    if (updated.posterId && updated.posterId !== user.id) {
      const titleText = "Service accepted";
      const bodyText = `${updated.acceptedByName || "A member"} accepted "${updated.title}".`;
      const data = { section: "services", itemId: id };
      await Promise.all([
        createNotification(db, updated.posterId, {
          type: "service_accepted",
          title: titleText,
          body: bodyText,
          data,
        }),
        sendPushNotifications(
          await getUserPushTokens(db, updated.posterId),
          titleText,
          bodyText,
          data,
        ),
      ]);
    }

    return NextResponse.json({ data: updated });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to accept service");
  }
}
