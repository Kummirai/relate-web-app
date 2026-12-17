import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/community-auth";
import { rpcFailureResponse, supabaseRpc } from "@/lib/supabase-rpc";
import { getSkillsFramework } from "@/lib/skills";

/**
 * Everything a leader needs about one member, in one call: membership and
 * join state, induction, meeting attendance, learning, care items, partner,
 * giving, roles, engagement and device reach.
 *
 * `GET /api/admin/member-dossier?userId=<id>` — admin only.
 *
 * Kept separate from `/api/admin/streaks?userId=` so that screen stays the
 * lean payload it was scoped to; this one runs many small projected queries
 * and is only hit when a single member sheet is opened.
 *
 * Streak days, the activity feed, orders and the appraisal history are read from
 * Supabase, where those rows now live. The membership, learning, care and
 * governance blocks are still Mongo, so this sheet is the one place the two
 * stores meet.
 */

const OPEN_ORDER_STATES = ["received", "payment_received"];

function iso(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function str(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

/** An RPC that failed shape-wise must not throw the whole sheet out. */
function list(value: unknown): any[] {
  return Array.isArray(value) ? value : [];
}

async function findUserDoc(db: any, id: string) {
  const byId = await db.collection("user").findOne({ id });
  if (byId) return byId;
  if (ObjectId.isValid(id)) {
    return db.collection("user").findOne({ _id: new ObjectId(id) });
  }
  return null;
}

/** skillId → title and level name, from the same framework document the apps read. */
async function skillTitles(db: any) {
  const framework = await getSkillsFramework(db);
  const map = new Map<string, { name: string; clubSlug: string; levels: Map<string, string> }>();
  for (const club of framework?.clubs ?? []) {
    for (const skill of club.skills ?? []) {
      map.set(
        skill.id,
        {
          name: skill.name,
          clubSlug: club.slug,
          levels: new Map((skill.levels ?? []).map((level) => [level.id, level.name])),
        },
        );
    }
  }
  return map;
}

export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const uid = str(request.nextUrl.searchParams.get("userId")).trim();
    if (!uid) {
      return NextResponse.json({ error: "userId is required" }, { status: 400 });
    }

    const db = await getDb();
    const user = await findUserDoc(db, uid);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }
    const id = str(user.id) || str(user._id);

    const [
      applications,
      registrations,
      induction,
      meetings,
      skillRows,
      titles,
      moduleRows,
      honors,
      helpOpen,
      helpTotal,
      requests,
      coupleRows,
      skillConnections,
      jobApplications,
      serviceStats,
      chatRows,
      orderRows,
      sponsorships,
      offices,
      appraisals,
      reach,
      eventsJoined,
      groupsJoined,
      savedItems,
      camps,
      sports,
      grants,
      panel,
      pushRows,
      prayerPrefs,
      restores,
    ] = await Promise.all([
      db
        .collection("club_join_applications")
        .find({ userId: id }, { projection: { clubSlug: 1, status: 1, reference: 1, teamName: 1, createdAt: 1 } })
        .sort({ createdAt: -1 })
        .limit(6)
        .toArray(),
      db
        .collection("club_registrations")
        .find({ userId: id }, { projection: { clubSlug: 1, createdAt: 1 } })
        .sort({ createdAt: -1 })
        .limit(6)
        .toArray(),
      db
        .collection("onboarding_induction")
        .findOne({ userId: id }, { projection: { status: 1, startDate: 1, dueDate: 1, submittedAt: 1, reviewedAt: 1 } }),
      supabaseRpc<any[]>(
        "board_meetings_for_member",
        { p_member_id: id, p_limit: 20 },
        admin.id,
      ).then((rows) => (Array.isArray(rows) ? rows : [])),
      db
        .collection("skill_progress")
        .find({ userId: id }, { projection: { skillId: 1, levelId: 1, status: 1, updatedAt: 1 } })
        .sort({ updatedAt: -1 })
        .limit(12)
        .toArray(),
      skillTitles(db),
      db
        .collection("module_progress")
        .find({ userId: id }, { projection: { completed: 1, deliverableSubmitted: 1 } })
        .toArray(),
      db
        .collection("honor_progress")
        .find({ userId: id }, { projection: { badgeId: 1, status: 1, updatedAt: 1 } })
        .sort({ updatedAt: -1 })
        .limit(8)
        .toArray(),
      db
        .collection("help_requests")
        .find(
          { userId: id, status: { $in: ["open", "in_progress"] } },
          { projection: { helpType: 1, urgency: 1, createdAt: 1 } },
        )
        .sort({ createdAt: -1 })
        .limit(4)
        .toArray(),
      db.collection("help_requests").countDocuments({ userId: id }),
      // Anonymous requests stay anonymous even from an admin sheet.
      db
        .collection("community_requests")
        .find(
          { userId: id, anonymous: { $ne: true } },
          { projection: { title: 1, category: 1, createdAt: 1 } },
        )
        .sort({ createdAt: -1 })
        .limit(4)
        .toArray(),
      db
        .collection("couples")
        .find(
          { $or: [{ spouseA: id }, { spouseB: id }], status: "linked" },
          { projection: { spouseA: 1, spouseB: 1 } },
        )
        .limit(1)
        .toArray(),
      db.collection("community_skill_connections").countDocuments({ userId: id }),
      db.collection("community_job_applications").countDocuments({ userId: id }),
      supabaseRpc<any>("service_member_stats", { p_member_id: id }, admin.id),
      db
        .collection("club_chat_messages")
        .find({ userId: id }, { projection: { createdAt: 1 } })
        .sort({ createdAt: -1 })
        .limit(1)
        .toArray(),
      supabaseRpc<any[]>("store_orders_mine", {}, id),
      db
        .collection("sponsorships")
        .find({ userId: id }, { projection: { status: 1, createdAt: 1 } })
        .sort({ createdAt: -1 })
        .limit(4)
        .toArray(),
      db
        .collection("volunteer_office_applications")
        .find({ userId: id }, { projection: { officeId: 1, status: 1, createdAt: 1 } })
        .sort({ createdAt: -1 })
        .limit(5)
        .toArray(),
      supabaseRpc<any[]>("appraisal_list", { p_member_id: id, p_limit: 5 }, admin.id),
      supabaseRpc<any>("activity_admin_stats", { p_user_id: id }, admin.id),
      db.collection("event_registrations").countDocuments({ userId: id }),
      db.collection("community_social_joins").countDocuments({ userId: id }),
      db.collection("user_bookmarks").countDocuments({ userId: id }),
      db.collection("camp_registrations").countDocuments({ userId: id }),
      db
        .collection("sports_registrations")
        .find({ userId: id }, { projection: { teamId: 1, position: 1, status: 1 } })
        .limit(4)
        .toArray(),
      db.collection("school_grants").countDocuments({ userId: id }),
      supabaseRpc<any>("streak_admin_stats", { p_user_id: id }, admin.id),
      db
        .collection("push_tokens")
        .find({ userId: id }, { projection: { platform: 1, updatedAt: 1 } })
        .toArray(),
      db.collection("user_prayer_preferences").findOne({ userId: id }, { projection: { enabled: 1 } }),
      supabaseRpc<any[]>(
        "activity_admin_list",
        { p_user_id: id, p_type: "streak_restore", p_limit: 5 },
        admin.id,
      ),
    ]);

    const partnerId = coupleRows[0]
      ? str(coupleRows[0].spouseA) === id
        ? str(coupleRows[0].spouseB)
        : str(coupleRows[0].spouseA)
      : "";
    const partner = partnerId
      ? await db.collection("user").findOne(
          { $or: [{ id: partnerId }, ...(ObjectId.isValid(partnerId) ? [{ _id: new ObjectId(partnerId) }] : [])] },
          { projection: { name: 1 } },
        )
      : null;

    // The register keys a sitting may hold for this member: the better-auth id
    // and, for rows written while the console was Mongo's, their ObjectId.
    const memberKeys = new Set([str(user.id), str(user._id)].filter(Boolean));
    const myRsvps = meetings
      .map((meeting: any) => ({
        meeting,
        rsvp: (meeting.rsvps ?? []).find((r: any) => memberKeys.has(str(r.userId))),
      }))
      .filter((row: any) => row.rsvp);
    const attending = myRsvps.filter((row: any) => row.rsvp.status === "ATTENDING").length;
    const apologies = myRsvps.filter((row: any) => row.rsvp.status === "APOLOGY").length;

    const orders = list(orderRows);
    const openOrders = orders.filter((row: any) => OPEN_ORDER_STATES.includes(str(row.status))).length;
    const chatCount = await db.collection("club_chat_messages").countDocuments({ userId: id });
    const modulesDone = moduleRows.filter((row: any) => row.completed).length;

    return NextResponse.json({
      data: {
        userId: id,
        membership: {
          applications: applications.map((row: any) => ({
            clubSlug: str(row.clubSlug) || null,
            status: str(row.status) || null,
            reference: str(row.reference) || null,
            teamName: str(row.teamName) || null,
            createdAt: iso(row.createdAt),
          })),
          registrations: registrations.map((row: any) => ({
            clubSlug: str(row.clubSlug) || null,
            createdAt: iso(row.createdAt),
          })),
        },
        induction: induction
          ? {
              status: str(induction.status) || null,
              startDate: iso(induction.startDate),
              dueDate: iso(induction.dueDate),
              submittedAt: iso(induction.submittedAt),
              reviewedAt: iso(induction.reviewedAt),
            }
          : null,
        meetings: {
          tracked: myRsvps.length,
          attending,
          apologies,
          pending: myRsvps.filter((row: any) => row.rsvp.status === "PENDING").length,
          last: myRsvps.slice(0, 4).map((row: any) => ({
            title: str(row.meeting.title) || "Board meeting",
            scheduledDate: iso(row.meeting.scheduledDate),
            status: str(row.rsvp.status) || null,
          })),
        },
        learning: {
          skills: skillRows.map((row: any) => {
            const entry = titles.get(str(row.skillId));
            return {
              skillId: str(row.skillId),
              name: entry?.name || str(row.skillId).replace(/_/g, " "),
              clubSlug: entry?.clubSlug || null,
              levelName: entry?.levels.get(str(row.levelId)) || null,
              status: str(row.status) || null,
              updatedAt: iso(row.updatedAt),
            };
          }),
          modulesDone,
          modulesTotal: moduleRows.length,
          deliverables: moduleRows.filter((row: any) => row.deliverableSubmitted).length,
          honors: honors.map((row: any) => ({
            badgeId: str(row.badgeId),
            status: str(row.status) || null,
            updatedAt: iso(row.updatedAt),
          })),
        },
        care: {
          helpTotal,
          openHelp: helpOpen.map((row: any) => ({
            helpType: str(row.helpType) || null,
            urgency: str(row.urgency) || null,
            createdAt: iso(row.createdAt),
          })),
          requests: requests.map((row: any) => ({
            title: str(row.title) || str(row.category) || "Prayer request",
            category: str(row.category) || null,
            createdAt: iso(row.createdAt),
          })),
        },
        network: {
          partner: partner ? { id: partnerId, name: str(partner.name) || "Partner" } : null,
          skillConnections,
          jobApplications,
          servicesPosted: Number(serviceStats?.posted ?? 0),
          servicesAccepted: Number(serviceStats?.working ?? 0),
          chat: { count: chatCount, lastAt: chatRows[0] ? iso(chatRows[0].createdAt) : null },
        },
        giving: {
          openOrders,
          orders: orders.slice(0, 4).map((row: any) => ({
            orderNumber: str(row.orderNumber) || null,
            status: str(row.status) || null,
            total: typeof row.total === "number" ? row.total : null,
            currency: str(row.currency) || "ZAR",
            createdAt: iso(row.createdAt),
          })),
          sponsorships: sponsorships.map((row: any) => ({
            status: str(row.status) || null,
            createdAt: iso(row.createdAt),
          })),
        },
        roles: {
          role: str(user.role) || "user",
          offices: offices.map((row: any) => ({
            officeId: str(row.officeId) || null,
            status: str(row.status) || null,
            createdAt: iso(row.createdAt),
          })),
          appraisals: appraisals.map((row: any) => ({
            type: str(row.type) || null,
            season: str(row.season) || null,
            seasonYear: row.seasonYear ?? null,
            status: str(row.status) || null,
            createdAt: iso(row.createdAt),
          })),
        },
        engagement: {
          lastSeenAt: str(reach?.lastSeenAt) || null,
          activity30: Number(reach?.activity30) || 0,
          eventsJoined,
          groupsJoined,
          savedItems,
          camps,
          grants,
          sports: sports.map((row: any) => ({
            teamId: str(row.teamId) || null,
            position: str(row.position) || null,
            status: str(row.status) || null,
          })),
          prayerDayCount: Number(panel?.prayerDayCount) || 0,
          prayerDays30: Number(panel?.prayerDays30) || 0,
        },
        device: {
          pushTokens: pushRows.length,
          platforms: Array.from(new Set(pushRows.map((row: any) => str(row.platform)).filter(Boolean)),
          ),
          lastPushAt: iso(
            pushRows
              .map((row: any) => row.updatedAt)
              .filter(Boolean)
              .sort((a: any, b: any) => new Date(a).getTime() - new Date(b).getTime())
              .slice(-1)[0] ?? null,
          ),
          prayerReminders: prayerPrefs?.enabled !== false,
        },
        admin: {
          restores: list(restores).map((row: any) => ({
            actorName: str(row.actorName) || "Admin",
            itemTitle: str(row.itemTitle) || "Streak restored",
            createdAt: str(row.createdAt) || null,
          })),
        },
      },
    });
  } catch (err) {
    return rpcFailureResponse(err, "Failed to load member dossier");
  }
}
