import { NextRequest, NextResponse } from "next/server";
import {
  getPushTokensByUserIds,
  sendPushMessages,
  type PushMessage,
} from "@/lib/push";
import { withCpuTiming } from "@/lib/api-timing";
import { supabaseRpc } from "@/lib/supabase-rpc";

const STREAK_THRESHOLD = 3;
const TIME_ZONE = "Africa/Lusaka";

function dayKey(date: Date) {
  // en-CA formats as YYYY-MM-DD, matching the keys the app writes.
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(date);
}

type BatchRow = {
  userId: string;
  done: number;
  streak: number;
};

function buildReminder(done: number, pastStreak: number) {
  const remaining = STREAK_THRESHOLD - done;
  if (done >= STREAK_THRESHOLD) {
    return {
      title: "Streak secured",
      body: `${done} prayers today, ${pastStreak + 1} days strong. "Pray continually." — 1 Thess. 5:17`,
    };
  }
  if (pastStreak > 0) {
    return {
      title: "Keep your streak alive",
      body: `${remaining} more ${remaining === 1 ? "prayer" : "prayers"} keeps your ${pastStreak}-day streak alive. "Devote yourselves to prayer." — Col. 4:2`,
    };
  }
  if (done > 0) {
    return {
      title: "Time to pray",
      body: `${remaining} more ${remaining === 1 ? "prayer starts" : "prayers start"} a new streak. "The prayer of a righteous person is powerful." — James 5:16`,
    };
  }
  return {
    title: "Time to pray",
    body: 'One prayer starts a streak. "Draw near to God, and He will draw near to you." — James 4:8',
  };
}

/**
 * Daily prayer streak reminder (Vercel cron, 13:00 Africa/Lusaka — after the
 * noon prayer). Every message depends on the user's live prayer record for
 * that day: users behind on prayers are nudged (streak at risk, or start a
 * streak), and users who already reached the threshold get a "streak secured"
 * note. Requires CRON_SECRET when set (Vercel sends it automatically).
 *
 * The day maps are in Supabase now, so the sweep asks the database for the two
 * numbers each message needs — today's prayer count and the chain through
 * yesterday — a page at a time instead of shipping every member's map.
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
    const force = hasSecret && request.nextUrl.searchParams.get("force") === "1";
    const runKey = `streak-reminders:${today}`;
    const progressId = `streak-reminders:${today}`;
    let cursor = "";

    if (force) {
      await supabaseRpc("cron_release", { p_key: runKey });
      await supabaseRpc("cron_progress_clear", { p_key: progressId });
    } else {
      const claimed = await supabaseRpc<boolean>("cron_claim", { p_key: runKey });
      if (!claimed) {
        const progress = await supabaseRpc<{ done?: boolean; cursor?: string | null } | null>(
          "cron_progress_get",
          { p_key: progressId },
        );
        if (!progress || progress.done) {
          return NextResponse.json({ skipped: "already ran today", day: today });
        }
        cursor = typeof progress.cursor === "string" ? progress.cursor : "";
      }
    }

    const PAGE_SIZE = 200;
    let processedUsers = 0;
    let sent = 0;

    while (true) {
      const batch = await supabaseRpc<BatchRow[]>("streak_cron_batch", {
        p_today: today,
        p_after: cursor,
        p_limit: PAGE_SIZE,
      });
      const rows = Array.isArray(batch) ? batch : [];
      if (!rows.length) break;
      cursor = String(rows[rows.length - 1]?.userId || "");

      const streakUserIds = [
        ...new Set(rows.map((row) => String(row?.userId || "")).filter(Boolean)),
      ] as string[];
      const tokensByUser = streakUserIds.length
        ? await getPushTokensByUserIds(null, streakUserIds)
        : new Map<string, string[]>();
      const messages: PushMessage[] = [];

      for (const row of rows) {
        const userId = String(row?.userId || "");
        const tokens = tokensByUser.get(userId);
        if (!tokens?.length) continue;

        processedUsers++;
        const done = Number(row.done) || 0;
        const pastStreak = Number(row.streak) || 0;
        const { title, body } = buildReminder(done, pastStreak);
        const remaining = Math.max(0, STREAK_THRESHOLD - done);

        for (const to of tokens) {
          messages.push({
            to,
            title,
            body,
            data: { streakReminder: true, done, remaining },
          });
        }
      }

      await sendPushMessages(messages);
      sent += messages.length;
      await supabaseRpc("cron_progress_set", {
        p_key: progressId,
        p_patch: { day: today, phase: "streak", cursor },
      });
      if (rows.length < PAGE_SIZE) break;
    }

    await supabaseRpc("cron_progress_set", {
      p_key: progressId,
      p_patch: { day: today, phase: "done", cursor: null, done: true },
    });

    return NextResponse.json({
      day: today,
      users: processedUsers,
      sent,
    });
  } catch (error) {
    console.error("[cron] streak reminders failed", error);
    return NextResponse.json(
      { error: "Failed to send streak reminders" },
      { status: 500 },
    );
  }
}

export const GET = withCpuTiming("cron/streak-reminders.GET", handleGet);
