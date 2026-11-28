import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import {
  createNotifications,
  type InAppNotificationEntry,
} from "@/lib/inapp-notify";
import {
  getPushTokensByUserIds,
  getUserPushTokens,
  sendPushMessages,
  type PushMessage,
} from "@/lib/push";
import { ONBOARDING_COLLECTION, getApproverId } from "@/lib/onboarding-induction";
import { withCpuTiming } from "@/lib/api-timing";

const TIME_ZONE = "Africa/Lusaka";
/** Records the assignee still has to act on. "pending" means it is already with the approver. */
const OUTSTANDING_STATUSES = ["assigned", "retake", "rejected"];

function dayKey(date: Date) {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(date);
}

function daysBetween(fromKey: string, toKey: string) {
  const from = new Date(`${fromKey}T00:00:00.000Z`).getTime();
  const to = new Date(`${toKey}T00:00:00.000Z`).getTime();
  return Math.round((to - from) / 86_400_000);
}

function prettyDay(key: string) {
  const [year, month, day] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function buildReminder(status: string, daysLeft: number, dueKey: string) {
  const due = prettyDay(dueKey);
  const needsRetake = status === "retake" || status === "rejected";
  const lead = needsRetake
    ? "Your onboarding and induction still needs resubmission. "
    : "";
  if (daysLeft < 0) {
    const days = Math.abs(daysLeft);
    return {
      title: "Onboarding & induction overdue",
      body: `${lead}It was due on ${due} — ${days} ${days === 1 ? "day" : "days"} ago. Open the app to submit it.`,
    };
  }
  if (daysLeft === 0) {
    return {
      title: "Onboarding & induction due today",
      body: `${lead}Today is the last day to submit. Open the app to complete it.`,
    };
  }
  return {
    title: needsRetake
      ? "Onboarding retake still open"
      : "Onboarding & induction reminder",
    body: `${lead}You have ${daysLeft} ${daysLeft === 1 ? "day" : "days"} left — due ${due}.`,
  };
}

/**
 * Daily onboarding/induction nudge, both directions:
 * - assignees with an outstanding record (assigned, retake or rejected) get a
 *   reminder that follows the live record — days left, due today, or overdue;
 * - the approver gets a reminder for each submission that has been waiting on
 *   review for a day or more.
 * Each stops on its own once the record moves on.
 */
async function handleGet(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") || "";
  const isVercelCron = request.headers.get("x-vercel-cron") === "1";
  const hasSecret = Boolean(secret) && auth === `Bearer ${secret}`;
  const authorized = secret ? hasSecret : isVercelCron;
  if (!authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const db = await getDb();
    const today = dayKey(new Date());
    const startOfTodayUtc = new Date(`${today}T00:00:00+02:00`);
    const force = hasSecret && request.nextUrl.searchParams.get("force") === "1";

    const progressId = `onboarding-reminders:${today}`;
    const PAGE_SIZE = 200;
    let phase: "assignees" | "approvers" = "assignees";
    let cursor: unknown = null;
    let records = 0;
    let pendingReview = 0;
    const messages: PushMessage[] = [];

    if (force) {
      await db.collection("cron_progress").deleteOne({ _id: progressId });
    } else {
      const claim = await db
        .collection("cron_runs")
        .updateOne(
          { _id: `onboarding-reminders:${today}` },
          { $setOnInsert: { createdAt: new Date() } },
          { upsert: true },
        );
      if (!claim.upsertedCount) {
        const progress = await db
          .collection("cron_progress")
          .findOne({ _id: progressId });
        if (!progress || progress.done) {
          return NextResponse.json({ skipped: "already ran today", day: today });
        }
        phase = progress.phase === "approvers" ? "approvers" : "assignees";
        cursor = progress.cursor ?? null;
      }
    }

    if (phase === "assignees") {
      while (true) {
        const docs = await db
          .collection(ONBOARDING_COLLECTION)
          .find(
            {
              status: { $in: OUTSTANDING_STATUSES },
              dueDate: { $type: "date" },
              ...(cursor ? { _id: { $gt: cursor } } : {}),
            },
            { projection: { userId: 1, status: 1, dueDate: 1 } },
          )
          .sort({ _id: 1 })
          .limit(PAGE_SIZE)
          .toArray();
        if (!docs.length) break;
        cursor = docs[docs.length - 1]._id;

        const userIds = [
          ...new Set(
            docs.map((doc) => String(doc.userId || "")).filter(Boolean),
          ),
        ] as string[];
        const tokensByUser = userIds.length
          ? await getPushTokensByUserIds(db, userIds)
          : new Map<string, string[]>();

        const notifications: InAppNotificationEntry[] = [];
        for (const doc of docs) {
          const userId = String(doc.userId || "");
          if (!userId) continue;
          const dueKey = dayKey(new Date(doc.dueDate));
          const status = String(doc.status || "assigned");
          const { title, body } = buildReminder(
            status,
            daysBetween(today, dueKey),
            dueKey,
          );
          const data = {
            route: "/onboarding-induction",
            action: "form",
            submissionId: String(doc._id),
            status,
            dueDate: dueKey,
            onboardingReminder: true,
          };

          notifications.push({
            userId,
            type: "onboarding_induction",
            title,
            body,
            data,
          });
          for (const to of tokensByUser.get(userId) || []) {
            messages.push({ to, title, body, data });
          }
        }
        await createNotifications(db, notifications);
        records += docs.length;
        await db.collection("cron_progress").updateOne(
          { _id: progressId },
          {
            $set: {
              day: today,
              phase: "assignees",
              cursor,
              updatedAt: new Date(),
            },
          },
          { upsert: true },
        );
        if (docs.length < PAGE_SIZE) break;
      }
      phase = "approvers";
      cursor = null;
      await db.collection("cron_progress").updateOne(
        { _id: progressId },
        {
          $set: {
            day: today,
            phase: "approvers",
            cursor: null,
            updatedAt: new Date(),
          },
        },
        { upsert: true },
      );
    }

    if (phase === "approvers") {
      const approverId = await getApproverId(db);
      if (approverId) {
        const approverTokens = [...new Set(await getUserPushTokens(db, approverId))];
        while (true) {
          const pending = await db
            .collection(ONBOARDING_COLLECTION)
            .find(
              {
                status: "pending",
                submittedAt: { $type: "date", $lt: startOfTodayUtc },
                ...(cursor ? { _id: { $gt: cursor } } : {}),
              },
              {
                projection: {
                  userId: 1,
                  userName: 1,
                  userEmail: 1,
                  submittedAt: 1,
                },
              },
            )
            .sort({ _id: 1 })
            .limit(PAGE_SIZE)
            .toArray();
          if (!pending.length) break;
          cursor = pending[pending.length - 1]._id;

          const notifications: InAppNotificationEntry[] = [];
          for (const doc of pending) {
            const waiting = daysBetween(dayKey(new Date(doc.submittedAt)), today);
            if (waiting < 1) continue;
            pendingReview++;
            const who = String(doc.userName || doc.userEmail || "An admin");
            const title = "Onboarding waiting for your review";
            const body = `${who} submitted their onboarding and induction ${
              waiting === 1 ? "yesterday" : `${waiting} days ago`
            } — it is still waiting for your approval.`;
            const data = {
              route: "/onboarding-induction",
              action: "review",
              submissionId: String(doc._id),
              status: "pending",
              reviewReminder: true,
            };
            notifications.push({
              userId: approverId,
              type: "onboarding_induction",
              title,
              body,
              data,
            });
            for (const to of approverTokens) {
              messages.push({ to, title, body, data });
            }
          }
          await createNotifications(db, notifications);
          await db.collection("cron_progress").updateOne(
            { _id: progressId },
            {
              $set: {
                day: today,
                phase: "approvers",
                cursor,
                updatedAt: new Date(),
              },
            },
            { upsert: true },
          );
          if (pending.length < PAGE_SIZE) break;
        }
      }
    }

    await sendPushMessages(messages);
    await db.collection("cron_progress").updateOne(
      { _id: progressId },
      {
        $set: {
          day: today,
          phase: "done",
          cursor: null,
          done: true,
          updatedAt: new Date(),
          completedAt: new Date(),
        },
      },
      { upsert: true },
    );

    return NextResponse.json({
      day: today,
      records,
      pendingReview,
      sent: messages.length,
    });
  } catch (error) {
    console.error("[cron] onboarding reminders failed", error);
    return NextResponse.json(
      { error: "Failed to send onboarding reminders" },
      { status: 500 },
    );
  }
}

export const GET = withCpuTiming("cron/onboarding-reminders.GET", handleGet);
