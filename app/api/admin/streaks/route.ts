import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";

/**
 * The console's prayer-streak sheet: search, one member's panel, the restore
 * audit log, and the restore write itself.
 *
 * Streak storage and the 3-prayers-a-day rule live in Supabase now, so the
 * numbers on this screen are the same ones the phone computes — the route only
 * decides which view was asked for. The member record and the counts that are
 * still Mongo-backed (skills, requests, events, groups, bookmarks) are read
 * beside it.
 */

async function findUserDoc(db: any, id: string) {
  const byId = await db.collection("user").findOne({ id });
  if (byId) return byId;
  if (ObjectId.isValid(id)) {
    return db.collection("user").findOne({ _id: new ObjectId(id) });
  }
  return null;
}

function uidOf(doc: any): string {
  return doc?.id || doc?._id?.toString() || "";
}

export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const adminId = admin.id;
    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search")?.trim() || "";
    const userId = searchParams.get("userId")?.trim() || "";

    // Activity log view: recent admin streak restores.
    if (searchParams.get("logs") === "1") {
      const logs = await supabaseRpc<any[]>("activity_admin_list", {
        p_type: "streak_restore",
        p_limit: 50,
      }, adminId);
      return NextResponse.json({ data: Array.isArray(logs) ? logs : [] });
    }

    // Detail view for a single user: profile, engagement stats and a recent
    // activity feed, used by the mobile dashboard and the web admin sheet.
    if (userId) {
      const db = await getDb();
      const user = await findUserDoc(db, userId);
      if (!user) {
        return NextResponse.json({ error: "User not found" }, { status: 404 });
      }
      const uid = uidOf(user);
      const [panel, studyRows, skillRows, recentActivity, prayerRequests, eventsJoined, groupsJoined, savedItems] =
        await Promise.all([
          supabaseRpc<any>("streak_admin_stats", { p_user_id: uid }, adminId),
          supabaseRpc<any[]>("study_progress_list", { p_user_id: uid }, adminId),
          db
            .collection("skill_progress")
            .find({ userId: uid }, { projection: { skillId: 1, status: 1 } })
            .toArray(),
          supabaseRpc<any[]>("activity_admin_list", { p_user_id: uid, p_limit: 12 }, adminId),
          db.collection("community_requests").countDocuments({ userId: uid }),
          db.collection("event_registrations").countDocuments({ userId: uid }),
          db.collection("community_social_joins").countDocuments({ userId: uid }),
          db.collection("user_bookmarks").countDocuments({ userId: uid }),
        ]);

      const days: Record<string, unknown> = panel?.days && typeof panel.days === "object" ? panel.days : {};
      const prayerStreak = Number(panel?.prayerStreak) || 0;
      const prayerDayCount = Number(panel?.prayerDayCount ?? Object.keys(days).length) || 0;
      const studies = Array.isArray(studyRows) ? studyRows : [];
      const skillsCompleted = skillRows.filter((r: any) => r.status === "complete").length;
      const lessonsCompleted = studies.reduce(
        (sum: number, r: any) => sum + (Number(r.completedLessons) || 0),
        0,
      );
      const clubName =
        typeof user.club === "string" ? user.club : user.club?.name ?? null;

      return NextResponse.json({
        data: {
          user: {
            id: uid,
            name: user.name || "Unknown",
            email: user.email || "",
            image: user.image || null,
            role: user.role || "user",
            phone: user.phone || null,
            club: clubName,
            clubSlug: user.clubSlug || null,
            age: user.age ?? null,
            gender: user.gender || null,
            location: user.location || null,
            skills: Array.isArray(user.skills) ? user.skills : [],
            interests: Array.isArray(user.interests) ? user.interests : [],
            createdAt: user.createdAt || null,
          },
          prayerStreak,
          prayerDayCount,
          prayerRecentDays: Array.isArray(panel?.prayerRecentDays)
            ? panel.prayerRecentDays
            : Object.keys(days).sort().reverse().slice(0, 14),
          stats: {
            prayerStreak,
            prayerDayCount,
            lessonsCompleted,
            coursesStarted: studies.length,
            skillsCompleted,
            skillsEnrolled: skillRows.length,
            prayerRequests,
            eventsJoined,
            groupsJoined,
            savedItems,
          },
          recentActivity: (Array.isArray(recentActivity) ? recentActivity : []).map((a: any) => ({
            _id: a._id,
            type: a.type || "",
            section: a.section || null,
            itemTitle: a.itemTitle || null,
            createdAt: a.createdAt || null,
          })),
        },
      });
    }

    // Search view (name or email).
    if (search.length < 2) {
      return NextResponse.json({ data: [] });
    }
    const hits = await supabaseRpc<any[]>("streak_admin_search", {
      p_search: search,
      p_limit: 10,
    }, adminId);
    return NextResponse.json({ data: Array.isArray(hits) ? hits : [] });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to fetch streaks");
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await request.json();
    const userId = typeof body.userId === "string" ? body.userId.trim() : "";
    if (!userId) {
      return NextResponse.json({ error: "userId is required" }, { status: 400 });
    }
    if (body.prayerStreak === undefined) {
      return NextResponse.json({ success: true, data: {} });
    }

    const db = await getDb();
    const user = await findUserDoc(db, userId);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }
    // The backfill, the bounds and the audit entry are the RPC's job so a
    // restore cannot land halfway: days written, log missing.
    const out = await supabaseRpc<Record<string, unknown>>("streak_admin_restore", {
      p_user_id: uidOf(user),
      p_target: Number(body.prayerStreak),
    }, admin.id);

    return NextResponse.json({ success: true, data: out ?? {} });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to restore streaks");
  }
}
