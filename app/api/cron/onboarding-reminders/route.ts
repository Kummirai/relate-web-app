import { NextRequest, NextResponse } from "next/server";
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
import { withCpuTiming } from "@/lib/api-timing";
import { supabaseRpc } from "@/lib/supabase-rpc";

const TIME_ZONE = "Africa/Lusaka";

type AssigneeRow = {
  id: string;
  userId: string;
  status: string;
  dueDate: string | null;
};

type ApproverRow = {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  submittedAt: string | null;
};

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
    const today = dayKey(new Date());
    const startOfTodayUtc = new Date(`${today}T00:00:00+02:00`).toISOString();
    const force = hasSecret && request.nextUrl.searchParams.get("force") === "1";
    const runKey = `onboarding-reminders:${today}`;
    const progressId = `onboarding-reminders:${today}`;
    const PAGE_SIZE = 200;
    let phase: "assignees" | "approvers" = "assignees";
    let cursor = "";
    let records = 0;
    let pendingReview = 0;
    const messages: PushMessage[] = [];

    if (force) {
      await supabaseRpc("cron_release", { p_key: runKey });
      await supabaseRpc("cron_progress_clear", { p_key: progressId });
    } else {
      const claimed = await supabaseRpc<boolean>("cron_claim", { p_key: runKey });
      if (!claimed) {
        const progress = await supabaseRpc<{
          phase?: string | null;
          cursor?: string | null;
          done?: boolean;
        } | null>("cron_progress_get", { p_key: progressId });
        if (!progress || progress.done) {
          return NextResponse.json({ skipped: "already ran today", day: today });
        }
        phase = progress.phase === "approvers" ? "approvers" : "assignees";
        cursor = typeof progress.cursor === "string" ? progress.cursor : "";
      }
    }

    if (phase === "assignees") {
      while (true) {
        const batch = await supabaseRpc<AssigneeRow[]>("onboarding_reminder_batch", {
          p_phase: "assignees",
          p_after: cursor,
          p_limit: PAGE_SIZE,
        });
        const docs = Array.isArray(batch) ? batch : [];
        if (!docs.length) break;
        cursor = String(docs[docs.length - 1]?.id || "");

        const userIds = [
          ...new Set(
            docs.map((doc) => String(doc.userId || "")).filter(Boolean),
          ),
        ] as string[];
        const tokensByUser = userIds.length
          ? await getPushTokensByUserIds(null, userIds)
          : new Map<string, string[]>();

        const notifications: InAppNotificationEntry[] = [];
        for (const doc of docs) {
          const userId = String(doc.userId || "");
          if (!userId) continue;
          const dueKey = String(doc.dueDate || "").slice(0, 10);
          if (!dueKey) continue;
          const status = String(doc.status || "assigned");
          const { title, body } = buildReminder(
            status,
            daysBetween(today, dueKey),
            dueKey,
          );
          const data = {
            route: "/onboarding-induction",
            action: "form",
            submissionId: String(doc.id),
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
        await createNotifications(null, notifications);
        records += docs.length;
        await supabaseRpc("cron_progress_set", {
          p_key: progressId,
          p_patch: { day: today, phase: "assignees", cursor },
        });
        if (docs.length < PAGE_SIZE) break;
      }
      phase = "approvers";
      cursor = "";
      await supabaseRpc("cron_progress_set", {
        p_key: progressId,
        p_patch: { day: today, phase: "approvers", cursor: null },
      });
    }

    if (phase === "approvers") {
      const approverId = await supabaseRpc<string | null>("onb_approver_id");
      if (approverId) {
        const approverTokens = [...new Set(await getUserPushTokens(null, approverId))];
        while (true) {
          const batch = await supabaseRpc<ApproverRow[]>("onboarding_reminder_batch", {
            p_phase: "approvers",
            p_after: cursor,
            p_before: startOfTodayUtc,
            p_limit: PAGE_SIZE,
          });
          const pending = Array.isArray(batch) ? batch : [];
          if (!pending.length) break;
          cursor = String(pending[pending.length - 1]?.id || "");

          const notifications: InAppNotificationEntry[] = [];
          for (const doc of pending) {
            const submittedAt = new Date(String(doc.submittedAt || ""));
            const submittedKey = Number.isNaN(submittedAt.getTime())
              ? today
              : dayKey(submittedAt);
            const waiting = daysBetween(submittedKey, today);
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
              submissionId: String(doc.id),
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
          await createNotifications(null, notifications);
          await supabaseRpc("cron_progress_set", {
            p_key: progressId,
            p_patch: { day: today, phase: "approvers", cursor },
          });
          if (pending.length < PAGE_SIZE) break;
        }
      }
    }

    await sendPushMessages(messages);
    await supabaseRpc("cron_progress_set", {
      p_key: progressId,
      p_patch: { day: today, phase: "done", cursor: null, done: true },
    });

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
