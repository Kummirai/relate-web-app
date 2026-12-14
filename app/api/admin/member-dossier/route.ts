import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { requireAdmin, fetchParticipants } from "@/lib/community-auth";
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
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function iso(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function str(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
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
    const since30 = new Date(Date.now() - 30 * DAY_MS);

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
      servicesPosted,
      servicesAccepted,
      chatRows,
      orderRows,
      openOrders,
      sponsorships,
      offices,
      appraisals,
      lastSeen,
      activity30,
      eventsJoined,
      groupsJoined,
      savedItems,
      camps,
      sports,
      grants,
      streakDoc,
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
      db
        .collection("board_meetings")
        .find({ "rsvps.userId": id }, { projection: { title: 1, scheduledDate: 1, status: 1, rsvps: 1 } })
        .sort({ scheduledDate: -1 })
        .limit(20)
        .toArray(),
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
      db.collection("club_services").countDocuments({ posterId: id }),
      db.collection("club_services").countDocuments({ acceptedById: id, status: "accepted" }),
      db
        .collection("club_chat_messages")
        .find({ userId: id }, { projection: { createdAt: 1 } })
        .sort({ createdAt: -1 })
        .limit(1)
        .toArray(),
      db
        .collection("orders")
        .find({ userId: id }, { projection: { orderNumber: 1, status: 1, total: 1, currency: 1, createdAt: 1 } })
        .sort({ createdAt: -1 })
        .limit(4)
        .toArray(),
      db
        .collection("orders")
        .countDocuments({ userId: id, status: { $in: ["received", "payment_received"] } }),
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
      db
        .collection("appraisals")
        .find({ subjectUserId: id }, { projection: { type: 1, season: 1, seasonYear: 1, status: 1, createdAt: 1 } })
        .sort({ createdAt: -1 })
        .limit(5)
        .toArray(),
      db
        .collection("user_activity")
        .find({ userId: id }, { projection: { createdAt: 1 } })
        .sort({ createdAt: -1 })
        .limit(1)
        .toArray(),
      db.collection("user_activity").countDocuments({ userId: id, createdAt: { $gte: since30 } }),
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
      db.collection("user_streaks").findOne({ userId: id }, { projection: { streaks: 1 } }),
      db
        .collection("push_tokens")
        .find({ userId: id }, { projection: { platform: 1, updatedAt: 1 } })
        .toArray(),
      db.collection("user_prayer_preferences").findOne({ userId: id }, { projection: { enabled: 1 } }),
      db
        .collection("user_activity")
        .find({ userId: id, type: "streak_restore" }, { projection: { actorId: 1, itemTitle: 1, details: 1, createdAt: 1 } })
        .sort({ createdAt: -1 })
        .limit(5)
        .toArray(),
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

    const myRsvps = meetings
      .map((meeting: any) => ({
        meeting,
        rsvp: (meeting.rsvps ?? []).find((r: any) => str(r.userId) === id),
      }))
      .filter((row: any) => row.rsvp);
    const attending = myRsvps.filter((row: any) => row.rsvp.status === "ATTENDING").length;
    const apologies = myRsvps.filter((row: any) => row.rsvp.status === "APOLOGY").length;

    const streaks: Record<string, unknown> =
      streakDoc?.streaks && typeof streakDoc.streaks === "object" ? streakDoc.streaks : {};
    const streakKeys = Object.keys(streaks).sort().reverse();

    const chatCount = await db.collection("club_chat_messages").countDocuments({ userId: id });
    const modulesDone = moduleRows.filter((row: any) => row.completed).length;
    const actors = await fetchParticipants(db, restores.map((row: any) => row.actorId));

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
          servicesPosted,
          servicesAccepted,
          chat: { count: chatCount, lastAt: chatRows[0] ? iso(chatRows[0].createdAt) : null },
        },
        giving: {
          openOrders,
          orders: orderRows.map((row: any) => ({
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
          lastSeenAt: lastSeen[0] ? iso(lastSeen[0].createdAt) : null,
          activity30: activity30 && Number.isFinite(activity30) ? activity30 : 0,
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
          prayerDayCount: streakKeys.length,
          prayerDays30: streakKeys.filter((key) => new Date(`${key}T00:00:00`) >= since30).length,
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
          restores: restores.map((row: any) => ({
            actorName: actors.get(str(row.actorId))?.name || "Admin",
            itemTitle: str(row.itemTitle) || "Streak restored",
            createdAt: iso(row.createdAt),
          })),
        },
      },
    });
  } catch {
    return NextResponse.json({ error: "Failed to load member dossier" }, { status: 500 });
  }
}
