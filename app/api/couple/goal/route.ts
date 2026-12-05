import { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { resolveSession } from "@/lib/community-auth";
import {
  GOAL_MENU_COLLECTION,
  MILESTONE_CONFIG_COLLECTION,
  COUPLE_GOAL_COLLECTION,
  COUPLES_COLLECTION,
  MILESTONE_CONFIG,
  GOAL_MENU_ITEMS,
  now,
  resolveUserDoc,
  addMonths,
  monthsBetween,
  markLessonCompleted,
  currentSeasonKey,
} from "@/lib/couple";
import { ensureSparkDefaults } from "@/lib/spark-content";
import { notifyUser } from "@/lib/spark-notify";

/** GET  /api/couple/goal      goal menu + couple's current goal (with monthly & milestones)
 *  POST /api/couple/goal      choose goal / set target / link guiding word / agree / edit target
 */

async function requireCouple(request: NextRequest) {
  const session = await resolveSession(request);
  if (!session) return null;
  const db = await getDb();
  const user = await resolveUserDoc(db, session.id);
  if (!user) return null;
  const couple = await db.collection(COUPLES_COLLECTION).findOne({
    $or: [{ spouseA: user._id.toString() }, { spouseB: user._id.toString() }],
    status: "linked",
  });
  if (!couple) return null;
  return { db, user, couple };
}

export async function GET(request: NextRequest) {
  try {
    const resolved = await requireCouple(request);
    if (!resolved) {
      return new Response(JSON.stringify({ error: "Sign in and link a couple" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    const { db, user, couple } = resolved;

    await ensureSparkDefaults(db);

    const me = user._id.toString();

    // Goal menu (editable config; fallback to static list).
    let menu = await db.collection(GOAL_MENU_COLLECTION).findOne({ _id: "goal_menu" });
    let items;
    if (menu?.items?.length) {
      items = menu.items;
    } else {
      items = GOAL_MENU_ITEMS;
    }

    const milestoneConfig = await db.collection(MILESTONE_CONFIG_COLLECTION).findOne({ _id: "milestone_config" });
    const milestones = milestoneConfig?.phases?.length ? milestoneConfig.phases : MILESTONE_CONFIG;

    const goal = await db.collection(COUPLE_GOAL_COLLECTION).findOne({ coupleId: couple._id.toString() });

    return new Response(
      JSON.stringify({
        data: {
          coupleId: couple._id.toString(),
          myId: me,
          iAmA: couple.spouseA === me,
          spouseId: couple.spouseA === me ? couple.spouseB : couple.spouseA,
          menu: items,
          milestones,
          goal: goal ? {
            id: goal._id.toString(),
            menuOptionId: goal.menuOptionId,
            targetAmount: goal.targetAmount,
            planStart: goal.planStart,
            planEnd: goal.planEnd,
            linkedGuidingWord: goal.linkedGuidingWord,
            status: goal.status,
            agreedByA: goal.agreedByA || false,
            agreedByB: goal.agreedByB || false,
            agreedAtA: goal.agreedAtA,
            agreedAtB: goal.agreedAtB,
            amountSetAside: goal.amountSetAside || 0,
            monthlyAmount:
              goal.targetAmount && goal.planEnd
                ? calculateMonthly(
                    goal.targetAmount,
                    goal.amountSetAside || 0,
                    new Date(goal.planStart),
                    new Date(goal.planEnd),
                  )
                : 0,
          } : null,
        },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("GET /api/couple/goal error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

export async function POST(request: NextRequest) {
  try {
    const resolved = await requireCouple(request);
    if (!resolved) {
      return new Response(JSON.stringify({ error: "Sign in and link a couple" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    const { db, user, couple } = resolved;

    const body = (await request.json().catch(() => ({}))) as {
      action?: "choose" | "setTarget" | "linkWord" | "agree" | "editTarget";
      menuOptionId?: string;
      targetAmount?: number;
      linkedGuidingWord?: string;
    };
    const action = body.action || "choose";
    const menuOptionId = String(body.menuOptionId || "").trim();
    const targetAmount = Number.isFinite(body.targetAmount) ? body.targetAmount : null;
    const linkedGuidingWord = typeof body.linkedGuidingWord === "string" ? body.linkedGuidingWord.trim() : "";

    const me = user._id.toString();
    const spouseId = couple.spouseA === me ? couple.spouseB : couple.spouseA;
    const nowTs = now();

    const goal = await db.collection(COUPLE_GOAL_COLLECTION).findOne({ coupleId: couple._id.toString() });

    if (action === "choose") {
      if (!menuOptionId) {
        return new Response(JSON.stringify({ error: "menuOptionId is required" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (goal && goal.status === "agreed") {
        return new Response(JSON.stringify({ error: "You already have an agreed goal" }), {
          status: 409,
          headers: { "Content-Type": "application/json" },
        });
      }
      const planStart = couple.planYearStart || nowTs;
      const planEnd = addMonths(new Date(planStart), 60);

      await db.collection(COUPLE_GOAL_COLLECTION).updateOne(
        { coupleId: couple._id.toString() },
        {
          $set: {
            menuOptionId,
            targetAmount: null,
            planStart,
            planEnd,
            linkedGuidingWord: "",
            status: "suggested",
            agreedByA: me === couple.spouseA ? true : false,
            agreedByB: me === couple.spouseB ? true : false,
            agreedAtA: me === couple.spouseA ? nowTs : null,
            agreedAtB: me === couple.spouseB ? nowTs : null,
            amountSetAside: 0,
            monthlyAmount: 0,
            updatedAt: nowTs,
          },
          $setOnInsert: { coupleId: couple._id.toString(), createdAt: nowTs },
        },
        { upsert: true },
      );
    } else if (action === "setTarget") {
      if (!targetAmount || targetAmount <= 0) {
        return new Response(JSON.stringify({ error: "Target must be a number greater than zero" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (!goal) {
        return new Response(JSON.stringify({ error: "No goal to set target on" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      const isAgreed = goal.status === "agreed";
      const monthly = calculateMonthly(targetAmount, goal.amountSetAside || 0, new Date(goal.planStart), new Date(goal.planEnd));
      await db.collection(COUPLE_GOAL_COLLECTION).updateOne(
        { coupleId: couple._id.toString() },
        {
          $set: {
            targetAmount,
            monthlyAmount: monthly,
            status: isAgreed ? "suggested" : goal.status,
            agreedByA: isAgreed ? false : goal.agreedByA,
            agreedByB: isAgreed ? false : goal.agreedByB,
            agreedAtA: isAgreed ? null : goal.agreedAtA,
            agreedAtB: isAgreed ? null : goal.agreedAtB,
            updatedAt: nowTs,
          },
        },
      );
    } else if (action === "linkWord") {
      if (!linkedGuidingWord) {
        return new Response(JSON.stringify({ error: "linkedGuidingWord is required" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (!goal) {
        return new Response(JSON.stringify({ error: "No goal to link word to" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      await db.collection(COUPLE_GOAL_COLLECTION).updateOne(
        { coupleId: couple._id.toString() },
        { $set: { linkedGuidingWord, updatedAt: nowTs } },
      );
    } else if (action === "agree") {
      if (!goal) {
        return new Response(JSON.stringify({ error: "No goal to agree to" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (!goal.targetAmount || goal.targetAmount <= 0) {
        return new Response(JSON.stringify({ error: "Set a target amount first" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (!goal.linkedGuidingWord) {
        return new Response(JSON.stringify({ error: "Link a guiding word first" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      const update: any = { updatedAt: nowTs };
      if (me === couple.spouseA) {
        update.agreedByA = true;
        update.agreedAtA = nowTs;
      } else {
        update.agreedByB = true;
        update.agreedAtB = nowTs;
      }
      const agreedByA = update.agreedByA ?? goal.agreedByA;
      const agreedByB = update.agreedByB ?? goal.agreedByB;
      if (agreedByA && agreedByB) {
        update.status = "agreed";
      }
      await db.collection(COUPLE_GOAL_COLLECTION).updateOne({ coupleId: couple._id.toString() }, { $set: update });
    } else if (action === "editTarget") {
      if (!targetAmount || targetAmount <= 0) {
        return new Response(JSON.stringify({ error: "Target must be a number greater than zero" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (!goal) {
        return new Response(JSON.stringify({ error: "No goal to edit" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      const monthly = calculateMonthly(targetAmount, goal.amountSetAside || 0, new Date(goal.planStart), new Date(goal.planEnd));
      await db.collection(COUPLE_GOAL_COLLECTION).updateOne(
        { coupleId: couple._id.toString() },
        {
          $set: {
            targetAmount,
            monthlyAmount: monthly,
            status: "suggested",
            agreedByA: false,
            agreedByB: false,
            agreedAtA: null,
            agreedAtB: null,
            updatedAt: nowTs,
          },
        },
      );
    }
    if (action === "choose" || action === "setTarget" || action === "editTarget" || action === "linkWord") {
      await notifyUser(db, spouseId, {
        type: "spark_goal_pending",
        title: "Your 5-year goal needs your agreement",
        body: "Your spouse updated your shared goal. Open Spark Club to review and agree.",
        data: { sparkLesson: "lesson-2" },
      });
    }
    const updated = await db.collection(COUPLE_GOAL_COLLECTION).findOne({ coupleId: couple._id.toString() });
    if (updated?.status === "agreed") {
      await markLessonCompleted(db, couple._id.toString(), "lesson-2", currentSeasonKey());
    }
    return new Response(
      JSON.stringify({
        data: {
          ok: true,
          goal: updated ? {
            id: updated._id.toString(),
            menuOptionId: updated.menuOptionId,
            targetAmount: updated.targetAmount,
            planStart: updated.planStart,
            planEnd: updated.planEnd,
            linkedGuidingWord: updated.linkedGuidingWord,
            status: updated.status,
            agreedByA: updated.agreedByA || false,
            agreedByB: updated.agreedByB || false,
            agreedAtA: updated.agreedAtA,
            agreedAtB: updated.agreedAtB,
            amountSetAside: updated.amountSetAside || 0,
            monthlyAmount: updated.monthlyAmount || 0,
          } : null,
        },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("POST /api/couple/goal error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

function calculateMonthly(targetAmount: number, amountSetAside: number, planStart: Date, planEnd: Date): number {
  const nowTs = now();
  const monthsRemaining = Math.max(0, monthsBetween(nowTs, planEnd));
  if (monthsRemaining < 1) {
    return Math.ceil(Math.max(0, targetAmount - amountSetAside));
  }
  const remaining = Math.max(0, targetAmount - amountSetAside);
  return Math.ceil(remaining / monthsRemaining);
}
