import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, resolveSession } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";

/**
 * Study progress, stored in Supabase `user_study_progress`.
 *
 * Progress is personal, so the caller must be signed in and may only touch their
 * own rows. Admins may read another member's progress via ?userId=. Both rules
 * live in the RPCs (`study_progress_list` / `study_progress_save`), which is why
 * the route only forwards the member it authenticated as `p_actor`.
 */

type ProgressRow = {
  _id: string;
  userId: string;
  slug: string;
  title: string;
  completedLessons: number;
  totalLessons: number;
  startedAt: string | null;
  updatedAt: string | null;
};

const num = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : null;
};

export async function GET(request: NextRequest) {
  try {
    const session = await resolveSession(request);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const requested = request.nextUrl.searchParams.get("userId");
    let userId = session.id;
    if (requested && requested !== session.id) {
      const admin = await requireAdmin(request);
      if (!admin) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
      }
      userId = requested;
    }

    const rows = await supabaseRpc<ProgressRow[]>("study_progress_list", { p_user_id: userId }, session.id);
    return NextResponse.json({ data: Array.isArray(rows) ? rows : [] });
  } catch {
    return NextResponse.json({ data: [] });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await resolveSession(request);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const data = await request.json();
    const { slug, title, completedLessons, totalLessons } = data ?? {};
    if (!slug) {
      return NextResponse.json({ error: "slug is required" }, { status: 400 });
    }

    // Writes always land on the caller's own row, whatever userId was sent:
    // the RPC keys off the actor it was handed, never off the payload.
    await supabaseRpc(
      "study_progress_save",
      {
        p_slug: String(slug),
        p_title: typeof title === "string" ? title : "",
        p_completed: num(completedLessons),
        p_total: num(totalLessons),
      },
      session.id,
    );

    return NextResponse.json({ success: true });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to save progress");
  }
}
