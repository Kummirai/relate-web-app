import { NextRequest, NextResponse } from "next/server";
import { resolveSession } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";

type Inbox = {
  data: Record<string, unknown>[];
  hasMore: boolean;
  unread: number;
};

/**
 * The bell, from `app_notifications` — the table the phone reads. The Mongo
 * collection this used to query only ever held what the backend wrote, so the
 * two sides never saw each other's rows.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await resolveSession(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // `scope=all` is the read-history page behind the All section; it is
    // fetched on demand and paged by createdAt. Default stays unread-only.
    if (request.nextUrl.searchParams.get("scope") === "all") {
      const limitRaw = parseInt(request.nextUrl.searchParams.get("limit") || "", 10);
      const limit = Math.min(Math.max(Number.isNaN(limitRaw) ? 20 : limitRaw, 1), 50);
      const inbox = await supabaseRpc<Inbox>("notifications_inbox", {
        p_scope: "all",
        p_limit: limit,
        p_before: request.nextUrl.searchParams.get("before") || null,
      }, user.id);
      return NextResponse.json({ data: inbox.data, hasMore: inbox.hasMore });
    }

    const inbox = await supabaseRpc<Inbox>("notifications_inbox", {
      p_scope: "unread",
      p_limit: 100,
    }, user.id);
    return NextResponse.json({ data: inbox.data, unread: inbox.unread });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to fetch notifications");
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await resolveSession(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    await supabaseRpc("mark_all_notifications_read", {}, user.id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to update notifications");
  }
}
