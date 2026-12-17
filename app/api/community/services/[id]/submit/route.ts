import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import { notifyAdmins } from "@/lib/inapp-notify";
import { getAdminPushTokens, sendPushNotifications } from "@/lib/push";

/**
 * Submit completed work on a claimed service.
 *
 * Deliverable rules by type live in `service_submit` (see the migration):
 *  - bug:   GitHub PR/commit link the admin can open and merge
 *  - design: rendered image (upload URL from the app)
 *  - other: either
 *
 * Notifies every admin (in-app + push) that a review is waiting, including
 * the GitHub link for bug fixes.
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

    const body = await request.json();
    const updated = await supabaseRpc<Record<string, any>>(
      "service_submit",
      {
        p_id: id,
        p_note: typeof body.note === "string" ? body.note : "",
        p_github_link: typeof body.githubLink === "string" ? body.githubLink : null,
        p_image_url: typeof body.imageUrl === "string" ? body.imageUrl : null,
        p_image_urls: Array.isArray(body.imageUrls) ? body.imageUrls : [],
      },
      user.id,
    );

    const githubLink = updated.submission?.githubLink ?? null;
    const titleText = "Service work submitted";
    const bodyText = `${user.name || "A member"} submitted work on "${updated.title}"${
      githubLink ? ` — review on GitHub: ${githubLink}` : "."
    }`;
    const data = { section: "services", itemId: id };
    const db = await getDb();
    await Promise.all([
      notifyAdmins(db, { type: "service_submitted", title: titleText, body: bodyText, data }, user.id),
      sendPushNotifications(await getAdminPushTokens(db, user.id), titleText, bodyText, data),
    ]);

    return NextResponse.json({ data: updated });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to submit work");
  }
}
